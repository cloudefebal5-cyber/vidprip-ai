// static app bootstrap
window.VP = window.VP || {};
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstall = event;
  document.querySelectorAll('[data-install]').forEach((el) => el.classList.remove('hidden'));
  document.querySelectorAll('[data-install][hidden]').forEach((el) => { el.hidden = false; });
});
window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  document.querySelectorAll('[data-install]').forEach((el) => { el.classList.add('hidden'); el.hidden = true; });
});
async function promptInstall() {
  if (!deferredInstall) {
    window.VP.say('Use the browser menu (⋮) → Install app / Add to Home screen.');
    return;
  }
  deferredInstall.prompt();
  try { await deferredInstall.userChoice; } catch (error) { /* ignore */ }
  deferredInstall = null;
  document.querySelectorAll('[data-install]').forEach((el) => { el.classList.add('hidden'); el.hidden = true; });
}

// Keep only the composer above the keyboard; never let the page scroll away.
(function fitViewport() {
  const vv = window.visualViewport;
  const apply = () => {
    const h = vv ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`);
    document.body.classList.toggle('kb-open', h < window.screen.height * 0.72);
    if (window.scrollY || (vv && vv.offsetTop)) window.scrollTo(0, 0);
  };
  apply();
  if (vv) { vv.addEventListener('resize', apply); vv.addEventListener('scroll', apply); }
  window.addEventListener('resize', apply);
})();
const defaultSettings = {
  language: 'Auto',
  length: 'Normal',
  quizQuestions: '30',
  difficulty: 'Medium'
};
function readStorage(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (error) {
    console.error(`Unable to read ${key} from local storage`, error);
    return fallback;
  }
}

function readAuthSession() {
  try {
    let stored = localStorage.getItem('vp_auth');
    if (!stored) {
      stored = sessionStorage.getItem('vp_auth'); // migrate sessions saved by older versions
      if (stored) {
        localStorage.setItem('vp_auth', stored);
        sessionStorage.removeItem('vp_auth');
      }
    }
    const session = stored ? JSON.parse(stored) : null;
    if (!session?.access_token) return null;
    // Expired access tokens are fine: they are renewed automatically with the refresh token.
    if (session.expires_at && session.expires_at <= Date.now() / 1000 && !session.refresh_token) {
      localStorage.removeItem('vp_auth');
      return null;
    }
    return session;
  } catch (error) {
    console.error('Unable to read the sign-in session', error);
    return null;
  }
}

const appState = {
  mode: null,
  chats: readStorage('vp_chats', []),
  settings: { ...defaultSettings, ...readStorage('vp_settings', {}) },
  activeChatId: null,
  quizAnswers: {},
  auth: readAuthSession(),
  authMode: 'signin',
  attachments: [],
  pending: null,
  reveal: null,
  apiConfig: null,
  usage: null,
  imageAttachment: null
};
Object.defineProperty(appState, 'imageAttachment', {
  get() { return appState.attachments.find((item) => item.kind === 'image') || null; },
  set() {},
  enumerable: true
});

const homeStage = document.querySelector('.stage');
const homeHint = document.querySelector('.hint');
const greeting = document.getElementById('hi');
const textarea = document.getElementById('ta');
const sendBtn = document.getElementById('send');
const appsButton = document.querySelector('[aria-label="Apps"]');
const menuButton = document.querySelector('[aria-label="Menu"]');
const titleButton = document.getElementById('tbtn');
const modeMenu = document.getElementById('menu');
const contentToggle = document.getElementById('cbtn');
const subMenu = document.getElementById('sub');
const chip = document.getElementById('chip');

const publicConfigPromise = fetch('/api/public-config')
  .then(async (response) => {
    if (!response.ok) return readStorage('vp_config', null);
    const fresh = await response.json();
    try { localStorage.setItem('vp_config', JSON.stringify(fresh)); } catch (error) { /* ignore */ }
    return fresh;
  })
  .then((config) => {
    appState.apiConfig = config;
    updateUserDisplay();
    return config;
  })
  .catch((error) => {
    console.info('Running the local demo without server APIs.', error.message);
    const cached = readStorage('vp_config', null);
    appState.apiConfig = cached;
    return cached;
  });

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function updateUserDisplay() {
  const userName = document.getElementById('vp-user-name');
  const userEmail = document.getElementById('vp-user-email');
  const authAction = document.getElementById('vp-auth-action');
  const usageDisplay = document.querySelector('.vp-usage-mini strong');
  if (!userName || !userEmail || !authAction) return;

  if (appState.auth?.user) {
    userName.textContent = appState.auth.user.email || 'Signed in';
    userEmail.textContent = appState.usage
      ? `${appState.usage.used}/${appState.usage.limit} AI requests used today`
      : `Up to ${appState.apiConfig?.dailyRequestLimit || 20} AI requests/day`;
    authAction.textContent = 'Sign out';
  } else {
    userName.textContent = appState.apiConfig?.supabaseConfigured ? 'Guest' : 'Demo mode';
    userEmail.textContent = appState.apiConfig?.supabaseConfigured ? 'Sign in to use AI' : 'AI sign-in required';
    authAction.textContent = 'Sign in';
  }
  if (usageDisplay) {
    usageDisplay.textContent = appState.usage
      ? `${appState.usage.used} / ${appState.usage.limit} requests today`
      : appState.auth?.user
        ? 'Loading usage…'
        : appState.apiConfig?.supabaseConfigured
          ? 'Sign in to view usage'
          : 'Unavailable in demo mode';
  }
}

let refreshInFlight = null;
async function refreshAuthIfNeeded(config) {
  if (!appState.auth?.access_token) throw new Error('Sign in to continue.');
  if (appState.auth.expires_at > Date.now() / 1000 + 30) return;
  if (!appState.auth.refresh_token) {
    signOut();
    throw new Error('Your sign-in expired. Sign in again.');
  }
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      let refreshResponse;
      try {
        refreshResponse = await fetch(`${config.supabaseUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: config.supabaseAnonKey },
          body: JSON.stringify({ refresh_token: appState.auth.refresh_token })
        });
      } catch (error) {
        throw new Error('No internet connection. Check your network and try again.');
      }
      const refreshed = await refreshResponse.json().catch(() => ({}));
      if (!refreshResponse.ok || !refreshed.access_token) {
        if (refreshResponse.status >= 500 || refreshResponse.status === 429) {
          throw new Error('Sign-in service is busy. Please try again.');
        }
        signOut(); // refresh token is really invalid/revoked
        throw new Error('Your sign-in expired. Sign in again.');
      }
      appState.auth = {
        access_token: refreshed.access_token,
        refresh_token: refreshed.refresh_token,
        expires_at: refreshed.expires_at || (Date.now() / 1000 + Number(refreshed.expires_in || 3600)),
        user: refreshed.user || appState.auth.user
      };
      localStorage.setItem('vp_auth', JSON.stringify(appState.auth));
      updateUserDisplay();
    })().finally(() => { refreshInFlight = null; });
  }
  await refreshInFlight;
}

async function requestAI(path, payload) {
  const config = await publicConfigPromise;
  if (!config) {
    if (payload.image || payload.attachments?.length) throw new Error('Photo/file analysis needs the live Vercel API and Gemini keys.');
    return { demo: true, reason: 'Local demo mode: start the Vercel API and configure services for live AI.' };
  }
  if ((payload.image || payload.attachments?.length) && !config.providersConfigured?.includes('gemini')) {
    throw new Error('Configure a Gemini API key to analyze photos and files.');
  }
  if (!config.providersConfigured?.length) {
    return { demo: true, reason: 'AI providers are not configured. Showing demo output.' };
  }
  if (!config.supabaseConfigured || !appState.auth?.access_token) {
    throw new Error('Sign in to your Supabase account to use live AI.');
  }
  if (!config.usageConfigured) {
    throw new Error('Set SUPABASE_SERVICE_ROLE_KEY in the server environment to enable AI requests.');
  }
  await refreshAuthIfNeeded(config);

  const body = JSON.stringify({
    ...payload,
    language: appState.settings.language,
    length: appState.settings.length,
    difficulty: appState.settings.difficulty
  });
  const send = () => fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${appState.auth.access_token}`
    },
    body
  });
  let response;
  try {
    response = await send();
  } catch (networkError) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    try {
      response = await send(); // one automatic retry for a dropped connection
    } catch (secondError) {
      throw new Error('No internet connection. Check your network and try again.');
    }
  }
  let result;
  try {
    result = await response.json();
  } catch (error) {
    if (response.status === 404) {
      return { demo: true, reason: 'AI API routes are unavailable. Showing demo output.' };
    }
    if (response.status === 413) throw new Error('Files are too large. Use fewer or smaller photos.');
    if (response.status === 504 || response.status === 502) throw new Error('The AI took too long. Please try again.');
    throw new Error('The AI API returned an unreadable response.');
  }
  if (!response.ok) {
    throw new Error(result.error || `AI request failed with status ${response.status}.`);
  }
  if (result.usage) {
    appState.usage = result.usage;
    updateUserDisplay();
  }
  return { demo: false, data: result };
}

async function authenticatedGet(path) {
  const config = await publicConfigPromise;
  if (!config?.supabaseConfigured || !appState.auth?.access_token) {
    throw new Error('Sign in to load your account data.');
  }
  await refreshAuthIfNeeded(config);
  const response = await fetch(path, {
    headers: { Authorization: `Bearer ${appState.auth.access_token}` }
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Account request failed with status ${response.status}.`);
  return result;
}

async function authenticatedPost(path, payload) {
  const config = await publicConfigPromise;
  if (!config?.supabaseConfigured || !appState.auth?.access_token) {
    throw new Error('Sign in to save account data.');
  }
  await refreshAuthIfNeeded(config);
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${appState.auth.access_token}`
    },
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Account request failed with status ${response.status}.`);
  return result;
}

function clearCachedAccountHistory() {
  const accountKeys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
    .filter((key) => key && (
      key === 'vp_chats' ||
      key === 'vp_quizzes' ||
      key === 'vp_contents' ||
      key.startsWith('vp_quiz_') ||
      key.startsWith('vp_content_')
    ));
  for (const key of accountKeys) {
    localStorage.removeItem(key);
  }
}

async function loadAccountData() {
  const result = await authenticatedGet('/api/history');
  appState.chats = result.chats.map((chat) => {
    const messages = [...chat.messages].sort((a, b) => a.created_at.localeCompare(b.created_at));
    return {
      id: `chat-${chat.id}`,
      serverId: chat.id,
      message: messages.find((item) => item.role === 'user')?.content || chat.title,
      reply: messages.find((item) => item.role === 'assistant')?.content || '',
      messages: messages.map(({ role, content }) => ({ role, content })),
      createdAt: chat.created_at,
      mode: 'chat'
    };
  });
  appState.usage = result.usage;
  localStorage.removeItem('vp_quizzes');
  for (const row of result.quizzes) {
    const quiz = { ...row.payload, id: row.id, title: row.title };
    localStorage.setItem(`vp_quiz_${quiz.id}`, JSON.stringify(quiz));
    if (quiz.answers) {
      localStorage.setItem(`vp_quiz_answers_${quiz.id}`, JSON.stringify(quiz.answers));
    } else {
      localStorage.removeItem(`vp_quiz_answers_${quiz.id}`);
    }
  }
  localStorage.setItem('vp_quizzes', JSON.stringify(result.quizzes.map((row) => ({
    id: row.id, title: row.title, kind: null
  }))));
  localStorage.removeItem('vp_contents');
  for (const row of result.contents) {
    const content = { ...row.payload, id: row.id, title: row.title, kind: row.kind };
    localStorage.setItem(`vp_content_${content.id}`, JSON.stringify(content));
  }
  localStorage.setItem('vp_contents', JSON.stringify(result.contents.map((row) => ({
    id: row.id, title: row.title, kind: row.kind
  }))));
  appState.activeChatId = null;
  persistState();
  renderEmptyHome();
  updateDrawer();
  updateUserDisplay();
}

async function signInOrSignUp(mode, email, password) {
  const config = await publicConfigPromise;
  if (!config?.supabaseUrl || !config.supabaseAnonKey) {
    throw new Error('Supabase is not configured for this deployment.');
  }
  const path = mode === 'signup'
    ? '/auth/v1/signup'
    : '/auth/v1/token?grant_type=password';
  const response = await fetch(`${config.supabaseUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: config.supabaseAnonKey
    },
    body: JSON.stringify({ email, password })
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.msg || result.message || result.error_description || result.error || 'Unable to sign in.');
  }
  if (!result.access_token) {
    return { confirmationRequired: true };
  }
  clearCachedAccountHistory();
  appState.auth = {
    access_token: result.access_token,
    refresh_token: result.refresh_token,
    expires_at: result.expires_at || (Date.now() / 1000 + Number(result.expires_in || 3600)),
    user: result.user
  };
  appState.usage = null;
  appState.chats = [];
  appState.activeChatId = null;
  localStorage.setItem('vp_auth', JSON.stringify(appState.auth));
  updateUserDisplay();
  return { confirmationRequired: false };
}

function signOut() {
  appState.auth = null;
  appState.pending = null;
  appState.usage = null;
  appState.chats = [];
  appState.activeChatId = null;
  clearImageAttachment();
  clearCachedAccountHistory();
  localStorage.removeItem('vp_auth');
  updateUserDisplay();
  renderEmptyHome();
  updateDrawer();
  bindHashRoutes();
  window.VP.say('Signed out');
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function addToHistory(key, item) {
  const history = readStorage(key, []);
  history.unshift({ id: item.id, title: item.title, kind: item.kind || null });
  localStorage.setItem(key, JSON.stringify(history.slice(0, 100)));
}

const chatList = document.createElement('div');
chatList.className = 'vp-chat-list';
homeStage.appendChild(chatList);

const drawer = document.createElement('aside');
drawer.className = 'vp-drawer hidden';
drawer.innerHTML = `
  <div class="vp-drawer-backdrop"></div>
  <div class="vp-drawer-panel">
    <div class="vp-drawer-head">
      <div class="vp-brand"><img class="vp-brand-logo" src="assets/vidprep-ai-mark.png" alt=""><span>VidPrep AI</span></div>
      <button class="vp-close" aria-label="Close">✕</button>
    </div>
    <button class="vp-new-chat" id="vp-new-chat">New chat</button>
    <div class="vp-search-box"><input id="vpSearch" placeholder="Search chats" /></div>
    <div class="vp-chat-groups"></div>
    <button class="vp-install${deferredInstall ? '' : ' hidden'}" data-install id="vp-install" type="button">⬇ Install app</button>
    <div class="vp-user-card">
    <div class="vp-avatar">V</div>
    <div class="vp-user-details"><strong id="vp-user-name">Demo mode</strong><small id="vp-user-email">AI sign-in required</small></div>
    <button class="vp-auth-action" id="vp-auth-action" type="button">Sign in</button>
    <button class="vp-gear" data-target="#/settings" aria-label="Settings">⚙</button>
    </div>
  </div>
`;
document.body.appendChild(drawer);

const newChatButton = document.getElementById('vp-new-chat');
if (newChatButton) {
  newChatButton.addEventListener('click', () => {
    appState.mode = null;
    appState.activeChatId = null;
    setMode(null);
    renderEmptyHome();
    updateDrawer();
    drawer.classList.add('hidden');
  });
}

const authAction = document.getElementById('vp-auth-action');
authAction.addEventListener('click', () => {
  if (appState.auth) {
    signOut();
    return;
  }
  location.hash = '#/auth';
  bindHashRoutes();
});

const attachButton = document.querySelector('[aria-label="Attach"]');
const fileInput = document.createElement('input');
fileInput.type = 'file';
fileInput.multiple = true;
fileInput.accept = '.txt,.md,.csv,.pdf,text/plain,text/markdown,text/csv,application/pdf,image/*,video/*';
fileInput.hidden = true;
document.body.appendChild(fileInput);
const attachmentBar = document.createElement('div');
attachmentBar.className = 'vp-attachment-bar hidden';
attachmentBar.setAttribute('aria-live', 'polite');
document.querySelector('.comp .row').before(attachmentBar);

const MAX_FILES = 6;
const flatMedia = () => appState.attachments.flatMap((item) => item.frames || [{ mimeType: item.mimeType, base64: item.base64, name: item.name }]);

function renderAttachmentBar() {
  attachmentBar.classList.toggle('hidden', !appState.attachments.length);
  attachmentBar.innerHTML = appState.attachments.map((item) => `
    <div class="vp-chip">
      ${item.thumb ? `<img src="${item.thumb}" alt="">` : `<span class="ic">${item.kind === 'pdf' ? 'PDF' : 'FILE'}</span>`}
      <span class="nm">${escapeHTML(item.name)}</span>
      <button type="button" data-att-id="${item.id}" aria-label="Remove ${escapeHTML(item.name)}">×</button>
    </div>`).join('');
}

function clearImageAttachment() {
  appState.attachments = [];
  renderAttachmentBar();
}

attachmentBar.addEventListener('click', (event) => {
  const button = event.target.closest('[data-att-id]');
  if (!button) return;
  appState.attachments = appState.attachments.filter((item) => item.id !== button.dataset.attId);
  renderAttachmentBar();
});
attachButton.addEventListener('click', () => fileInput.click());

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('File reading failed.'));
    reader.readAsDataURL(file);
  });
}

// Shrinks photos/frames so several of them fit in one request (Vercel limit: 4.5 MB).
function drawScaled(source, width, height, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return { dataUrl, base64: dataUrl.slice(dataUrl.indexOf(',') + 1) };
}

async function compressImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unreadable image'));
      el.src = url;
    });
    let out = drawScaled(img, img.naturalWidth, img.naturalHeight, 1600, 0.85);
    if (out.base64.length > 900000) out = drawScaled(img, img.naturalWidth, img.naturalHeight, 1200, 0.72);
    const thumb = drawScaled(img, img.naturalWidth, img.naturalHeight, 96, 0.6).dataUrl;
    return { mimeType: 'image/jpeg', base64: out.base64, thumb };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function videoFrames(file, count) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error('This video format cannot be read on this device.'));
    });
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const frames = [];
    let thumb = null;
    for (let n = 0; n < count; n += 1) {
      const t = Math.min(duration - 0.05, (duration * (n + 0.5)) / count);
      await new Promise((resolve) => {
        video.onseeked = resolve;
        video.currentTime = Math.max(0, t);
      });
      const shot = drawScaled(video, video.videoWidth, video.videoHeight, 896, 0.7);
      frames.push({ mimeType: 'image/jpeg', base64: shot.base64, name: `${file.name} #${n + 1}` });
      if (!thumb) thumb = drawScaled(video, video.videoWidth, video.videoHeight, 96, 0.6).dataUrl;
    }
    return { frames, thumb };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function addAttachment(file) {
  const mode = appState.mode;
  const isImage = file.type.startsWith('image/');
  const isVideo = file.type.startsWith('video/');
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isImage && !isVideo && !isPdf) return false;
  if (mode === 'short' || mode === 'long') {
    window.VP.say('Photos, PDFs and videos work in Chat and Quiz mode.');
    return true;
  }
  if (mode === 'quiz' && !isImage) {
    window.VP.say('Quiz mode accepts photos. Switch to Chat to analyze PDFs or videos.');
    return true;
  }
  const used = flatMedia().length;
  if (used >= MAX_FILES) {
    window.VP.say(`You can attach up to ${MAX_FILES} items.`);
    return true;
  }
  const id = makeId('att');
  try {
    if (isImage) {
      if (mode === 'quiz' && appState.attachments.some((item) => item.kind === 'image')) {
        window.VP.say('Quiz mode uses one photo. Remove the current one first.');
        return true;
      }
      if (file.size > 25 * 1024 * 1024) { window.VP.say('This photo is too large.'); return true; }
      const image = await compressImage(file);
      appState.attachments.push({ id, kind: 'image', name: file.name || 'photo.jpg', ...image });
    } else if (isPdf) {
      if (file.size > 2.6 * 1024 * 1024) { window.VP.say('PDF must be smaller than 2.5 MB.'); return true; }
      const dataUrl = await readAsDataURL(file);
      appState.attachments.push({ id, kind: 'pdf', name: file.name, mimeType: 'application/pdf', base64: dataUrl.slice(dataUrl.indexOf(',') + 1) });
    } else {
      if (file.size > 300 * 1024 * 1024) { window.VP.say('This video is too large.'); return true; }
      window.VP.say('Reading video frames…');
      const { frames, thumb } = await videoFrames(file, Math.min(5, MAX_FILES - used));
      appState.attachments.push({ id, kind: 'video', name: file.name, frames, thumb });
      window.VP.say('Video attached (frames are analyzed, not audio).');
    }
    renderAttachmentBar();
  } catch (error) {
    console.error('Unable to prepare the attachment', error);
    window.VP.say(error.message || 'Unable to read this file.');
  }
  return true;
}

fileInput.addEventListener('change', async () => {
  const files = Array.from(fileInput.files || []);
  fileInput.value = '';
  for (const file of files) {
    if (await addAttachment(file)) continue;
    if (file.size > 1024 * 1024) {
      window.VP.say('Text files must be smaller than 1 MB.');
      continue;
    }
    try {
      let text = await file.text();
      if (text.length > 28000) {
        text = text.slice(0, 28000);
        window.VP.say('Long file: only the first 28,000 characters were added.');
      }
      textarea.value = [textarea.value.trim(), text].filter(Boolean).join('\n\n');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.focus();
    } catch (error) {
      console.error('Unable to read the selected attachment', error);
      window.VP.say('Unable to read this file.');
    }
  }
});

const voiceButton = document.querySelector('[aria-label="Voice input"]');
voiceButton.addEventListener('click', () => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    window.VP.say('Voice input is not supported in this browser.');
    return;
  }
  const recognition = new SpeechRecognition();
  recognition.lang = appState.settings.language === 'Hindi' ? 'hi-IN' : 'en-IN';
  recognition.interimResults = false;
  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    textarea.value = [textarea.value.trim(), transcript].filter(Boolean).join(' ');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.focus();
  };
  recognition.onerror = (event) => {
    window.VP.say(event.error === 'not-allowed' ? 'Allow microphone access to use voice input.' : 'Voice input could not start.');
  };
  recognition.start();
});

const libraryPop = document.createElement('div');
libraryPop.className = 'vp-library-pop hidden';
libraryPop.innerHTML = `
  <div class="vp-pop-head">Library</div>
  <button class="vp-pop-item" data-target="#/library/quizzes">Quiz history</button>
  <button class="vp-pop-item" data-target="#/library/content">Content history</button>
  <button class="vp-pop-item" data-target="#/library/saved">Saved</button>
  <div class="vp-usage-mini">Daily AI usage<br><strong>Unavailable in demo mode</strong></div>
`;
document.body.appendChild(libraryPop);

const screenLayer = document.createElement('div');
screenLayer.className = 'vp-screen-layer hidden';
document.body.appendChild(screenLayer);

function clampText(text, max = 60) {
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function getGreeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening';
}

function renderEmptyHome() {
  greeting.innerHTML = `Good ${getGreeting()}, there.<br>How can I help you today?`;
  homeHint.style.display = 'block';
  chatList.innerHTML = '';
  chatList.classList.remove('has-messages');
  document.body.classList.remove('in-chat');
}

function renderChatHistory() {
  const chat = appState.chats.find((item) => item.id === appState.activeChatId);
  const pending = appState.pending;
  if (!chat && !pending) {
    renderEmptyHome();
    return;
  }
  greeting.innerHTML = '';
  homeHint.style.display = 'none';
  chatList.classList.add('has-messages');
  document.body.classList.add('in-chat');
  const messages = [...(chat ? (chat.messages || [
    { role: 'user', content: chat.message },
    { role: 'assistant', content: chat.reply }
  ]) : [])];
  if (pending) messages.push({ role: 'user', content: pending.message });
  const lastIndex = messages.length - 1;
  chatList.innerHTML = messages.map((message, index) => message.role === 'assistant'
    ? `<div class="vp-message vp-message-assistant"><div class="vp-bubble assistant vp-md">${window.renderMarkdown(appState.reveal && index === lastIndex && !pending ? revealText(appState.reveal) : message.content)}</div></div>`
    : `<div class="vp-message vp-message-user"><div class="vp-bubble user">${escapeHTML(message.content)}</div></div>`
  ).join('') + (pending
    ? '<div class="vp-message vp-message-assistant"><div class="vp-thinking" role="status" aria-label="VidPrep AI is thinking"><img src="assets/vidprep-ai-mark.png" alt=""></div></div>'
    : '');
  window.typesetMath(chatList);
  requestAnimationFrame(() => { chatList.scrollTop = chatList.scrollHeight; });
}

// ---- ChatGPT-style typing: the answer appears word by word instead of all at once ----
function cutUnfinishedMath(text) {
  // Do not show a half-written formula or code block; it appears once it is complete.
  let out = text;
  const cutAt = (marker) => {
    const count = out.split(marker).length - 1;
    if (count % 2 === 1) out = out.slice(0, out.lastIndexOf(marker));
  };
  cutAt('```');
  cutAt('$$');
  const opens = (a, b) => out.lastIndexOf(a) > out.lastIndexOf(b);
  if (opens('\\[', '\\]')) out = out.slice(0, out.lastIndexOf('\\['));
  if (opens('\\(', '\\)')) out = out.slice(0, out.lastIndexOf('\\('));
  const singles = out.replace(/\$\$/g, '').split('$').length - 1;
  if (singles % 2 === 1) out = out.slice(0, out.lastIndexOf('$'));
  return out;
}

function revealText(reveal) {
  return reveal.pos >= reveal.text.length ? reveal.text : cutUnfinishedMath(reveal.text.slice(0, reveal.pos));
}

function stopReveal() {
  if (!appState.reveal) return;
  cancelAnimationFrame(appState.reveal.raf);
  appState.reveal = null;
}

function startReveal(fullText) {
  stopReveal();
  const text = String(fullText || '');
  if (!text || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  // Long answers type faster so nobody waits more than ~9 seconds.
  const perSecond = Math.max(90, text.length / 9);
  const reveal = { text, pos: 0, last: performance.now(), raf: 0 };
  appState.reveal = reveal;
  const tick = (now) => {
    if (appState.reveal !== reveal) return;
    reveal.pos = Math.min(text.length, reveal.pos + Math.max(1, Math.round(((now - reveal.last) / 1000) * perSecond)));
    reveal.last = now;
    // finish on a word boundary so words do not jump in the middle
    if (reveal.pos < text.length) {
      const nextSpace = text.slice(reveal.pos, reveal.pos + 12).search(/\s/);
      if (nextSpace > 0) reveal.pos += nextSpace;
    }
    const bubble = chatList.querySelector('.vp-message-assistant:last-child .vp-bubble');
    if (bubble) {
      const nearBottom = chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 140;
      bubble.innerHTML = window.renderMarkdown(revealText(reveal));
      window.typesetMath(bubble);
      if (nearBottom) chatList.scrollTop = chatList.scrollHeight;
    }
    if (reveal.pos >= text.length) {
      appState.reveal = null;
      return;
    }
    reveal.raf = requestAnimationFrame(tick);
  };
  reveal.raf = requestAnimationFrame(tick);
}

// ---- Visible "generating" card for quiz / content so the user never sees a frozen screen ----
let generatingTimer = null;
function showGenerating(kind) {
  hideGenerating();
  const steps = kind === 'quiz'
    ? ['Reading your topic…', 'Writing the questions…', 'Preparing the options…', 'Checking the answers…', 'Almost ready…']
    : ['Understanding your idea…', 'Writing the script…', 'Preparing titles and tags…', 'Almost ready…'];
  const box = document.createElement('div');
  box.id = 'vp-generating';
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  box.innerHTML = `<div class="vp-gen-card"><img src="assets/vidprep-ai-mark.png" alt=""><strong>${kind === 'quiz' ? 'Generating your quiz' : 'Generating your content'}</strong><span class="vp-gen-step">${steps[0]}</span><small class="vp-gen-wait"></small></div>`;
  document.body.appendChild(box);
  let index = 0;
  let seconds = 0;
  const stepEl = box.querySelector('.vp-gen-step');
  const waitEl = box.querySelector('.vp-gen-wait');
  generatingTimer = setInterval(() => {
    seconds += 1;
    if (seconds % 4 === 0 && index < steps.length - 1) { index += 1; stepEl.textContent = steps[index]; }
    if (seconds >= 20) waitEl.textContent = 'Taking a little longer than usual, please wait…';
  }, 1000);
}
function hideGenerating() {
  clearInterval(generatingTimer);
  generatingTimer = null;
  document.getElementById('vp-generating')?.remove();
}

function updateDrawer(query = '') {
  const groupsEl = drawer.querySelector('.vp-chat-groups');
  const normalizedQuery = query.trim().toLowerCase();
  const chats = appState.chats.filter((chat) => !normalizedQuery || (chat.message || '').toLowerCase().includes(normalizedQuery));
  if (!chats.length) {
    groupsEl.innerHTML = '<div class="vp-empty-state">No chats</div>';
    return;
  }
  groupsEl.innerHTML = chats.map((chat) => `
    <button class="vp-chat-item ${chat.id === appState.activeChatId ? 'active' : ''}" data-chat-id="${escapeHTML(chat.id)}">
      <span>${escapeHTML(clampText(chat.message || 'Untitled chat'))}</span>
    </button>
  `).join('');
}

function persistState() {
  localStorage.setItem('vp_chats', JSON.stringify(appState.chats));
  localStorage.setItem('vp_settings', JSON.stringify(appState.settings));
}

function generateReply(text) {
  const hint = text.toLowerCase();
  if (hint.includes('quiz')) return 'Quiz ke liye topic ko thoda aur specific karo. Main MCQs, solutions aur review bana sakta hoon.';
  if (hint.includes('short') || hint.includes('reel') || hint.includes('video')) return 'Shorts ke liye hook, 3-second punch aur CTA ke sath script banaya ja sakta hai.';
  if (hint.includes('math') || hint.includes('formula') || hint.includes('physics') || hint.includes('chem') || hint.includes('biology')) return 'Main formulas aur step-by-step logic ke sath clear answer de sakta hoon. Agar chaho toh quiz bhi bana sakta hoon.';
  return 'Main samajh gaya. Tumhare topic ke liye ek concise, useful response prepare kar raha hoon. Agar chaho toh aaj ka quiz ya content brief bhi bana sakta hoon.';
}

function chatNormal(message, reply, provider = null, serverId = null, existingChat = null) {
  const messages = [
    ...(existingChat?.messages || []),
    { role: 'user', content: message },
    { role: 'assistant', content: reply || generateReply(message) }
  ];
  const chat = {
    ...existingChat,
    id: serverId ? `chat-${serverId}` : existingChat?.id || makeId('chat'),
    serverId: serverId || existingChat?.serverId || null,
    message: messages.find((item) => item.role === 'user')?.content || message,
    reply: messages[messages.length - 1].content,
    messages,
    provider,
    createdAt: existingChat?.createdAt || new Date().toISOString(),
    mode: 'chat'
  };
  appState.chats = appState.chats.filter((item) => item.id !== chat.id);
  appState.chats.unshift(chat);
  appState.activeChatId = chat.id;
  persistState();
  stopReveal();
  if (reply) appState.reveal = { text: reply, pos: 0, last: performance.now(), raf: 0 };
  renderChatHistory();
  if (reply) startReveal(reply);
  updateDrawer();
}

function saveQuiz(quiz) {
  quiz.id = quiz.id || makeId('quiz');
  quiz.title = quiz.title || 'Generated quiz';
  quiz.subject = quiz.subject || 'General Study';
  quiz.questions = quiz.questions || [];
  quiz.completed = false;
  appState.quizAnswers[quiz.id] = {};
  localStorage.setItem(`vp_quiz_${quiz.id}`, JSON.stringify(quiz));
  addToHistory('vp_quizzes', quiz);
  location.hash = `#/quiz/${quiz.id}`;
  renderQuiz(quiz);
}

function renderQuizMock(title, prompt, count = 10) {
  const quiz = {
    title: title || clampText(prompt || 'New quiz', 40),
    subject: 'General Study',
    questions: Array.from({ length: count }, (_, idx) => ({
      id: idx + 1,
      q: `${idx + 1}. ${prompt || 'Concept ko samjhiye'} par based question?`,
      options: ['Option A', 'Option B', 'Option C', 'Option D'],
      correctIndex: 0,
      solution: 'Correct answer is Option A because it matches the source concept and the fundamental rule.'
    }))
  };
  saveQuiz(quiz);
}

function renderQuiz(quiz) {
  const answers = readStorage(`vp_quiz_answers_${quiz.id}`, {});
  appState.quizAnswers[quiz.id] = answers;
  screenLayer.className = 'vp-screen-layer';
  screenLayer.innerHTML = `
    <div class="vp-screen-card">
      <div class="vp-screen-head">
        <button class="vp-back" data-close="true">←</button>
        <h2>${escapeHTML(quiz.title)}</h2>
      </div>
      <div class="vp-quiz-meta">${quiz.questions.length} Questions • ${escapeHTML(quiz.subject)}</div>
      <div class="vp-progress-box">
        <div class="vp-progress-bar"><span style="width: ${Object.keys(answers).length / quiz.questions.length * 100}%"></span></div>
        <div class="vp-progress-text">${Object.keys(answers).length} / ${quiz.questions.length} answered</div>
      </div>
      <div class="vp-question-list">
        ${quiz.questions.map((question) => `
          <div class="vp-question-card">
            <div class="vp-question-number">${escapeHTML(question.id)}</div>
            <div class="vp-question-copy">${escapeHTML(question.q)}</div>
            <div class="vp-options">
              ${question.options.map((option, idx) => `<button class="vp-option ${Number(answers[question.id]) === idx ? 'selected' : ''}" data-quiz-id="${escapeHTML(quiz.id)}" data-question-id="${escapeHTML(question.id)}" data-index="${idx}">${String.fromCharCode(65 + idx)}. ${escapeHTML(option)}</button>`).join('')}
            </div>
          </div>
        `).join('')}
      </div>
      <button class="vp-primary" data-action="submit-quiz" data-quiz-id="${escapeHTML(quiz.id)}">Submit quiz</button>
    </div>
  `;
}

function renderQuizReview(quiz) {
  const answers = readStorage(`vp_quiz_answers_${quiz.id}`, {});
  const score = quiz.questions.reduce((total, question) => (
    total + (Number(answers[question.id]) === question.correctIndex ? 1 : 0)
  ), 0);
  screenLayer.className = 'vp-screen-layer';
  screenLayer.innerHTML = `
    <div class="vp-screen-card">
      <div class="vp-screen-head">
        <button class="vp-back" data-close="true">←</button>
        <h2>${escapeHTML(quiz.title)} — Results</h2>
      </div>
      <div class="vp-quiz-meta">Score: ${score} / ${quiz.questions.length}</div>
      <div class="vp-question-list">
        ${quiz.questions.map((question) => {
          const selected = Number(answers[question.id]);
          const isCorrect = selected === question.correctIndex;
          return `
            <div class="vp-question-card">
              <div class="vp-question-copy">${escapeHTML(question.q)}</div>
              <p class="vp-result ${isCorrect ? 'correct' : 'incorrect'}">${isCorrect ? 'Correct' : 'Incorrect'} · Your answer: ${Number.isInteger(selected) ? String.fromCharCode(65 + selected) : 'Not answered'}</p>
              <p>${escapeHTML(question.solution)}</p>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderContent(generatedContent) {
  const content = {
    ...generatedContent,
    id: generatedContent.id || makeId('content'),
    kind: generatedContent.kind || 'short',
    sections: generatedContent.sections || []
  };
  localStorage.setItem(`vp_content_${content.id}`, JSON.stringify(content));
  addToHistory('vp_contents', content);
  location.hash = `#/content/${content.id}`;
  screenLayer.className = 'vp-screen-layer';
  screenLayer.innerHTML = `
    <div class="vp-screen-card">
      <div class="vp-screen-head">
        <button class="vp-back" data-close="true">←</button>
        <h2>${escapeHTML(content.title)}</h2>
      </div>
      <div class="vp-stepper">
        ${content.sections.slice(0, 5).map((section, index) => `<div class="vp-step ${index === 0 ? 'active' : ''}">${escapeHTML(section.title)}</div>`).join('')}
      </div>
      ${content.sections.map((section) => `
        <div class="vp-content-card">
          <h3>${escapeHTML(section.title)}</h3>
          <p>${escapeHTML(section.text)}</p>
        </div>
      `).join('')}
      <button class="vp-primary" data-action="download-content" data-content-id="${escapeHTML(content.id)}">Download outline</button>
    </div>
  `;
}

function renderContentMock(kind, prompt) {
  renderContent({
    kind,
    title: `${kind === 'short' ? 'Shorts' : 'Long video'} — ${clampText(prompt || 'Topic', 32)}`,
    prompt,
    sections: [
      { title: 'Hook', text: 'Problem ko 3 seconds mein highlight karo.' },
      { title: 'Body', text: '3 key points, easy Hindi/Hinglish explanation, example, CTA.' },
      { title: 'CTA', text: 'Subscribe, comment, save this idea.' }
    ]
  });
}

function refreshModeDisplay() {
  const mode = appState.mode;
  const label = mode === 'quiz' ? 'Quiz' : mode === 'short' ? 'Shorts' : mode === 'long' ? 'Long video' : 'Generate';
  titleButton.firstChild.textContent = label;
  titleButton.setAttribute('aria-expanded', String(modeMenu.classList.contains('open')));
  chip.textContent = mode ? (mode === 'quiz' ? 'Quiz mode' : mode === 'short' ? 'Shorts' : mode === 'long' ? 'Long video' : 'Chat') : '';
  chip.classList.toggle('show', Boolean(mode));
  if (mode === 'quiz') {
    textarea.placeholder = 'Paste a paragraph, notes or video link…';
  } else if (mode === 'short') {
    textarea.placeholder = 'Enter a topic or video link for a Short…';
  } else if (mode === 'long') {
    textarea.placeholder = 'Enter a topic or video link for a long video…';
  } else {
    textarea.placeholder = 'Paste a link, topic or notes…';
  }
}

function setMode(mode) {
  if ((mode === 'short' || mode === 'long') && appState.attachments.length) clearImageAttachment();
  if (mode === 'quiz' && appState.attachments.some((item) => item.kind !== 'image')) {
    appState.attachments = appState.attachments.filter((item) => item.kind === 'image').slice(0, 1);
    renderAttachmentBar();
  }
  appState.mode = mode;
  window.__vpMode = mode;
  const allItems = document.querySelectorAll('[data-mode]');
  allItems.forEach((item) => {
    const isSelected = item.dataset.mode === mode;
    item.classList.toggle('on', isSelected);
    const tick = item.querySelector('.tick');
    if (tick) tick.style.display = isSelected ? 'block' : 'none';
  });
  if (contentToggle) {
    contentToggle.setAttribute('aria-expanded', String(subMenu.classList.contains('open')));
  }
  refreshModeDisplay();
}

window.VP = {
  getMode: () => appState.mode || null,
  setMode,
  getSettings: () => ({ ...appState.settings }),
  saveSettings: (settings = {}) => {
    appState.settings = { ...defaultSettings, ...appState.settings, ...settings };
    persistState();
    return appState.settings;
  },
  toastTimer: null,
  say: (text) => {
    if (typeof text !== 'string') return;
    const toast = document.getElementById('toast');
    clearTimeout(window.VP.toastTimer);
    toast.textContent = text;
    toast.classList.add('show');
    window.VP.toastTimer = setTimeout(() => toast.classList.remove('show'), 3000);
  },
  openMenu: () => modeMenu.classList.add('open'),
  closeMenu: () => modeMenu.classList.remove('open'),
  onSend: async (mode, text) => {
    const selectedMode = mode || appState.mode || null;
    const cleaned = String(text || '').trim();
    const imageQuiz = selectedMode === 'quiz' && Boolean(appState.imageAttachment);
    const hasFiles = flatMedia().length > 0;
    if (!cleaned && !imageQuiz && !(hasFiles && !selectedMode)) {
      textarea.focus();
      return;
    }
    if (sendBtn.disabled) return false;
    sendBtn.disabled = true;
    stopReveal();
    if (selectedMode) showGenerating(selectedMode === 'quiz' ? 'quiz' : 'content');
    try {
      if (selectedMode === 'quiz') {
        const result = await requestAI('/api/quiz-generate', {
          prompt: cleaned || undefined,
          count: Number(appState.settings.quizQuestions || 30),
          image: appState.imageAttachment
            ? {
              mimeType: appState.imageAttachment.mimeType,
              base64: appState.imageAttachment.base64
            }
            : undefined
        });
        if (result.demo) {
          renderQuizMock('Quiz from prompt', cleaned, Number(appState.settings.quizQuestions || 30));
          window.VP.say(result.reason);
        } else {
          saveQuiz(result.data);
          clearImageAttachment();
          window.VP.say(`Generated with ${result.data.provider}`);
        }
        return true;
      }
      if (selectedMode === 'short' || selectedMode === 'long') {
        const result = await requestAI('/api/content-generate', { prompt: cleaned, kind: selectedMode });
        if (result.demo) {
          renderContentMock(selectedMode, cleaned);
          window.VP.say(result.reason);
        } else {
          renderContent(result.data);
          window.VP.say(`Generated with ${result.data.provider}`);
        }
        return true;
      }

      const existingChat = appState.chats.find((item) => item.id === appState.activeChatId) || null;
      const media = flatMedia();
      const attachedNames = appState.attachments.map((item) => item.name);
      const question = cleaned || 'Analyze the attached file(s) and explain or solve what is in them.';
      const shown = attachedNames.length ? `📎 ${attachedNames.join(', ')}\n${cleaned}`.trim() : cleaned;
      appState.pending = { message: shown };
      renderChatHistory(); // show my message instantly + blinking logo while the AI thinks
      let result;
      try {
        result = await requestAI('/api/chat', {
          prompt: question,
          chatId: existingChat?.serverId || null,
          attachments: media.length ? media : undefined
        });
      } finally {
        appState.pending = null;
      }
      if (result.demo) {
        chatNormal(shown, null, null, null, existingChat);
        window.VP.say(result.reason);
      } else {
        chatNormal(shown, result.data.reply, result.data.provider, result.data.chatId, existingChat);
      }
      if (media.length) clearImageAttachment();
      return true;
    } catch (error) {
      console.error('Unable to complete the AI request', error);
      appState.pending = null;
      renderChatHistory();
      window.VP.say(error.message || 'AI request failed. Please try again.');
      return false;
    } finally {
      hideGenerating();
      sendBtn.disabled = false;
    }
  }
};

function gateNeeded() {
  return Boolean(appState.apiConfig?.supabaseConfigured) && !appState.auth?.access_token;
}

function renderAuthScreen(mode = 'signin', locked = gateNeeded()) {
  appState.authMode = mode;
  const isSignup = mode === 'signup';
  screenLayer.className = `vp-screen-layer${locked ? ' vp-gate' : ''}`;
  screenLayer.innerHTML = `
    <div class="vp-screen-card">
      ${locked
        ? `<div class="vp-gate-brand"><img src="assets/vidprep-ai-mark.png" alt=""><div class="t">VidPrep AI</div><div class="s">${isSignup ? 'Create your account to get started' : 'Sign in to continue'}</div></div>`
        : `<div class="vp-screen-head"><button class="vp-back" data-close="true" aria-label="Back">←</button><h2>${isSignup ? 'Create account' : 'Sign in'}</h2></div>`}
      <form class="vp-auth-form" id="vp-auth-form">
        <label>Email<input id="vp-auth-email" type="email" autocomplete="email" required></label>
        <label>Password<input id="vp-auth-password" type="password" autocomplete="${isSignup ? 'new-password' : 'current-password'}" minlength="8" required></label>
        <label class="vp-show-pw"><input type="checkbox" id="vp-show-pw"> Show password</label>
        <p class="vp-auth-error" id="vp-auth-error" role="status"></p>
        <button class="vp-primary" id="vp-auth-submit" type="submit">${isSignup ? 'Create account' : 'Sign in'}</button>
      </form>
      <button class="vp-auth-switch" id="vp-auth-switch" type="button">${isSignup ? 'Already have an account? Sign in' : 'New here? Create an account'}</button>
      <button class="vp-auth-switch ${deferredInstall ? '' : 'hidden'}" data-install type="button" id="vp-install-gate">Install VidPrep AI app</button>
    </div>
  `;
  document.getElementById('vp-show-pw').addEventListener('change', (event) => {
    document.getElementById('vp-auth-password').type = event.target.checked ? 'text' : 'password';
  });
  document.getElementById('vp-install-gate').addEventListener('click', promptInstall);
  document.getElementById('vp-auth-switch').addEventListener('click', () => {
    renderAuthScreen(isSignup ? 'signin' : 'signup', locked);
  });
  document.getElementById('vp-auth-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = document.getElementById('vp-auth-submit');
    const errorEl = document.getElementById('vp-auth-error');
    submit.disabled = true;
    errorEl.textContent = '';
    try {
      const email = document.getElementById('vp-auth-email').value.trim();
      const password = document.getElementById('vp-auth-password').value;
      const result = await signInOrSignUp(mode, email, password);
      if (result.confirmationRequired) {
        errorEl.textContent = 'Check your email to confirm your account, then sign in.';
        return;
      }
      screenLayer.className = 'vp-screen-layer hidden';
      screenLayer.innerHTML = '';
      if (location.hash) location.hash = '';
      try {
        await loadAccountData();
        window.VP.say('Signed in. Live AI is ready.');
      } catch (loadError) {
        console.error('Unable to load account history', loadError);
        window.VP.say('Signed in, but account history could not be loaded.');
      }
    } catch (error) {
      errorEl.textContent = error.message || 'Unable to sign in.';
    } finally {
      submit.disabled = false;
    }
  });
}

function bindHashRoutes() {
  if (gateNeeded()) {
    renderAuthScreen(appState.authMode || 'signin', true);
    return;
  }
  const hash = location.hash || '';
  if (hash.startsWith('#/auth')) {
    renderAuthScreen();
  } else if (hash.startsWith('#/settings')) {
    const settings = appState.settings;
    screenLayer.className = 'vp-screen-layer';
    screenLayer.innerHTML = `
      <div class="vp-screen-card">
        <div class="vp-screen-head"><button class="vp-back" data-close="true">←</button><h2>Settings</h2></div>
        <div class="vp-settings-card">
          <label>Reply language<select id="vp-setting-language">
            <option ${settings.language === 'Auto' ? 'selected' : ''}>Auto</option>
            <option ${settings.language === 'Hinglish' ? 'selected' : ''}>Hinglish</option>
            <option ${settings.language === 'English' ? 'selected' : ''}>English</option>
            <option ${settings.language === 'Hindi' ? 'selected' : ''}>Hindi</option>
          </select></label>
          <label>Length<select id="vp-setting-length">
            <option ${settings.length === 'Short' ? 'selected' : ''}>Short</option>
            <option ${settings.length === 'Normal' ? 'selected' : ''}>Normal</option>
            <option ${settings.length === 'Detailed' ? 'selected' : ''}>Detailed</option>
          </select></label>
          <label>Quiz questions<select id="vp-setting-quiz-questions">
            <option ${settings.quizQuestions === '10' ? 'selected' : ''}>10</option>
            <option ${settings.quizQuestions === '30' ? 'selected' : ''}>30</option>
            <option ${settings.quizQuestions === '40' ? 'selected' : ''}>40</option>
          </select></label>
          <label>Difficulty<select id="vp-setting-difficulty">
            <option ${settings.difficulty === 'Easy' ? 'selected' : ''}>Easy</option>
            <option ${settings.difficulty === 'Medium' ? 'selected' : ''}>Medium</option>
            <option ${settings.difficulty === 'Hard' ? 'selected' : ''}>Hard</option>
          </select></label>
          <button class="vp-primary" id="vp-save-settings">Save settings</button>
        </div>
      </div>
    `;
    const saveBtn = document.getElementById('vp-save-settings');
    saveBtn.addEventListener('click', () => {
      const nextSettings = {
        language: document.getElementById('vp-setting-language').value,
        length: document.getElementById('vp-setting-length').value,
        quizQuestions: document.getElementById('vp-setting-quiz-questions').value,
        difficulty: document.getElementById('vp-setting-difficulty').value
      };
      window.VP.saveSettings(nextSettings);
      window.VP.say('Settings saved');
      screenLayer.className = 'vp-screen-layer hidden';
      screenLayer.innerHTML = '';
      location.hash = '';
    });
  } else if (hash.startsWith('#/library/')) {
    screenLayer.className = 'vp-screen-layer';
    const type = hash.split('/').filter(Boolean).pop();
    const quizzes = readStorage('vp_quizzes', []);
    const contents = readStorage('vp_contents', []);
    const items = type === 'quizzes' ? quizzes : type === 'content' ? contents : [...quizzes, ...contents];
    screenLayer.innerHTML = `
      <div class="vp-screen-card">
        <div class="vp-screen-head"><button class="vp-back" data-close="true">←</button><h2>${type === 'quizzes' ? 'Quiz history' : type === 'content' ? 'Content history' : 'Saved'}</h2></div>
        <div class="vp-list-card">
          ${items.length ? items.map((item) => {
            const isContent = type === 'content' || Boolean(item.kind);
            return `<button class="vp-list-item" data-target="#/${isContent ? 'content' : 'quiz'}/${escapeHTML(item.id)}">${escapeHTML(item.title)}</button>`;
          }).join('') : '<div class="vp-empty-state">No saved items yet</div>'}
        </div>
      </div>
    `;
  } else if (hash.startsWith('#/quiz/')) {
    const id = hash.split('/').pop();
    const storedQuiz = readStorage(`vp_quiz_${id}`, null);
    if (!storedQuiz) {
      screenLayer.className = 'vp-screen-layer';
      screenLayer.innerHTML = '<div class="vp-screen-card"><div class="vp-screen-head"><button class="vp-back" data-close="true">←</button><h2>Quiz not found</h2></div></div>';
      return;
    }
    if (storedQuiz.completed) renderQuizReview(storedQuiz);
    else renderQuiz(storedQuiz);
  } else if (hash.startsWith('#/content/')) {
    const id = hash.split('/').pop();
    const saved = readStorage(`vp_content_${id}`, null);
    if (!saved) {
      screenLayer.className = 'vp-screen-layer';
      screenLayer.innerHTML = '<div class="vp-screen-card"><div class="vp-screen-head"><button class="vp-back" data-close="true">←</button><h2>Content not found</h2></div></div>';
      return;
    }
    screenLayer.className = 'vp-screen-layer';
    screenLayer.innerHTML = `
      <div class="vp-screen-card">
        <div class="vp-screen-head"><button class="vp-back" data-close="true">←</button><h2>${escapeHTML(saved.title)}</h2></div>
        ${saved.sections.map((section) => `<div class="vp-content-card"><h3>${escapeHTML(section.title)}</h3><p>${escapeHTML(section.text)}</p></div>`).join('')}
        <button class="vp-primary" data-action="download-content" data-content-id="${escapeHTML(saved.id)}">Download outline</button>
      </div>
    `;
  } else {
    screenLayer.className = 'vp-screen-layer hidden';
    screenLayer.innerHTML = '';
  }
}

menuButton.addEventListener('click', () => {
  drawer.classList.toggle('hidden');
});
appsButton.addEventListener('click', () => {
  libraryPop.classList.toggle('hidden');
});

const menuTitleButton = document.getElementById('tbtn');
if (menuTitleButton) {
  menuTitleButton.addEventListener('click', () => {
    const open = !modeMenu.classList.contains('open');
    modeMenu.classList.toggle('open', open);
    menuTitleButton.setAttribute('aria-expanded', String(open));
  });
}

document.querySelectorAll('[data-mode]').forEach((item) => {
  item.addEventListener('click', () => {
    const nextMode = item.dataset.mode;
    setMode(nextMode);
    modeMenu.classList.remove('open');
    titleButton.setAttribute('aria-expanded', 'false');
  });
});

contentToggle.addEventListener('click', () => {
  const next = !subMenu.classList.contains('open');
  subMenu.classList.toggle('open', next);
  contentToggle.setAttribute('aria-expanded', String(next));
});

subMenu.querySelectorAll('[data-mode]').forEach((item) => {
  item.addEventListener('click', () => {
    const nextMode = item.dataset.mode;
    setMode(nextMode);
    subMenu.classList.remove('open');
    contentToggle.setAttribute('aria-expanded', 'false');
  });
});

document.addEventListener('click', async (event) => {
  const target = event.target;
  const option = target.closest('.vp-option');
  if (option) {
    const quiz = readStorage(`vp_quiz_${option.dataset.quizId}`, null);
    if (!quiz || quiz.completed) return;
    const answers = appState.quizAnswers[quiz.id] || {};
    answers[option.dataset.questionId] = Number(option.dataset.index);
    appState.quizAnswers[quiz.id] = answers;
    localStorage.setItem(`vp_quiz_answers_${quiz.id}`, JSON.stringify(answers));
    const questionCard = option.closest('.vp-question-card');
    questionCard.querySelectorAll('.vp-option').forEach((choice) => choice.classList.remove('selected'));
    option.classList.add('selected');
    const answeredCount = Object.keys(answers).length;
    screenLayer.querySelector('.vp-progress-bar span').style.width = `${answeredCount / quiz.questions.length * 100}%`;
    screenLayer.querySelector('.vp-progress-text').textContent = `${answeredCount} / ${quiz.questions.length} answered`;
    return;
  }
  const action = target.closest('[data-action]');
  if (action && action.dataset.action === 'submit-quiz') {
    const quiz = readStorage(`vp_quiz_${action.dataset.quizId}`, null);
    if (!quiz) return;
    const answers = readStorage(`vp_quiz_answers_${quiz.id}`, {});
    if (Object.keys(answers).length < quiz.questions.length) {
      window.VP.say('Answer every question before submitting.');
      return;
    }
    action.disabled = true;
    let syncError = null;
    if (
      appState.auth?.access_token &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(quiz.id)
    ) {
      try {
        const result = await authenticatedPost('/api/history', {
          action: 'complete-quiz',
          quizId: quiz.id,
          answers
        });
        quiz.score = result.score;
        quiz.completedAt = result.completedAt;
      } catch (error) {
        console.error('Unable to sync quiz results', error);
        syncError = error;
      }
    }
    quiz.completed = true;
    quiz.answers = answers;
    localStorage.setItem(`vp_quiz_${quiz.id}`, JSON.stringify(quiz));
    renderQuizReview(quiz);
    if (syncError) window.VP.say('Quiz finished, but results could not be synced to your account.');
    return;
  }
  if (action && action.dataset.action === 'download-content') {
    const content = readStorage(`vp_content_${action.dataset.contentId}`, null);
    if (!content) {
      window.VP.say('This outline is no longer available.');
      return;
    }
    const outline = [
      content.title,
      '',
      ...content.sections.flatMap((section) => [section.title, section.text, ''])
    ].join('\n');
    const file = new Blob([outline], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${content.kind === 'long' ? 'long-video' : 'shorts'}-outline.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    window.VP.say('Outline downloaded');
    return;
  }
  const chatButton = target.closest('[data-chat-id]');
  if (chatButton) {
    appState.activeChatId = chatButton.dataset.chatId;
    renderChatHistory();
    updateDrawer(drawer.querySelector('#vpSearch').value);
    drawer.classList.add('hidden');
    return;
  }
  if (target.closest('.vp-drawer-backdrop')) {
    drawer.classList.add('hidden');
  }
  if (target.closest('.vp-close')) {
    drawer.classList.add('hidden');
  }
  if (target.closest('.vp-back')) {
    screenLayer.className = 'vp-screen-layer hidden';
    screenLayer.innerHTML = '';
    location.hash = '';
  }
  if (target.closest('[data-target]')) {
    const route = target.getAttribute('data-target');
    location.hash = route;
    bindHashRoutes();
    libraryPop.classList.add('hidden');
    drawer.classList.add('hidden');
  }
  if (!target.closest('.vp-library-pop') && !target.closest('[aria-label="Apps"]')) {
    libraryPop.classList.add('hidden');
  }
  if (!target.closest('.vp-drawer') && !target.closest('[aria-label="Menu"]')) {
    drawer.classList.add('hidden');
  }
});

drawer.querySelector('#vpSearch').addEventListener('input', (event) => {
  updateDrawer(event.target.value);
});

window.addEventListener('hashchange', bindHashRoutes);
document.getElementById('vp-install').addEventListener('click', promptInstall);

let booted = false;
async function finishBoot() {
  if (booted) return;
  booted = true;
  try {
    const config = appState.apiConfig;
    if (config?.supabaseConfigured && appState.auth) {
      try {
        await refreshAuthIfNeeded(config); // renew an old session silently instead of asking to sign in again
        await loadAccountData();
      } catch (error) {
        console.info('Session check:', error.message);
      }
    }
  } finally {
    document.body.classList.remove('vp-booting');
    document.getElementById('vp-splash')?.remove();
    bindHashRoutes();
  }
}
void publicConfigPromise.then(() => (booted ? bindHashRoutes() : finishBoot()));
setTimeout(finishBoot, 7000);

textarea.addEventListener('focus', () => {
  setTimeout(() => { chatList.scrollTop = chatList.scrollHeight; window.scrollTo(0, 0); }, 350);
});
window.addEventListener('DOMContentLoaded', () => {
  renderEmptyHome();
  updateDrawer();
  bindHashRoutes();
  setMode(null);
});

textarea.addEventListener('input', () => {
  textarea.style.height = 'auto';
  textarea.style.height = Math.min(textarea.scrollHeight, 140) + 'px';
});

async function sendCurrentMessage() {
  const value = (textarea.value || '').trim();
  const selectedMode = window.__vpMode || appState.mode || null;
  const imageQuiz = selectedMode === 'quiz' && Boolean(appState.imageAttachment);
  const filesOnly = !selectedMode && flatMedia().length > 0;
  if (!value && !imageQuiz && !filesOnly) {
    textarea.focus();
    return;
  }
  if (sendBtn.disabled) return;
  // Clear the box right away (like a chat app); put the text back if sending fails.
  textarea.value = '';
  textarea.style.height = 'auto';
  const sent = await window.VP.onSend(selectedMode, value);
  if (sent === false && !textarea.value) {
    textarea.value = value;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

sendBtn.addEventListener('click', sendCurrentMessage);
textarea.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void sendCurrentMessage();
  }
});
