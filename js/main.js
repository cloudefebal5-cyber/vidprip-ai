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
  difficulty: 'Medium',
  font: 'default',
  fontSize: 'medium',
  haptics: true,
  notifications: false,
  readLinks: true,
  typing: true,
  msgActions: true,
  autoSpeak: false,
  voiceLang: 'auto',
  voiceRate: '1',
  displayName: ''
};

// ---- appearance (theme / font / size) is applied before anything is drawn ----
function applyAppearance() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('vp_settings') || '{}'); } catch (error) { /* ignore */ }
  const root = document.documentElement;
  root.dataset.theme = 'light';
  root.dataset.font = saved.font || 'default';
  root.dataset.fsize = saved.fontSize || 'medium';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#f1f1f1');
}
applyAppearance();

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
  if ((payload.image || payload.attachments?.length) && !config.providersConfigured?.some((name) => ['gemini', 'groq', 'openrouter'].includes(name))) {
    throw new Error('Configure a Gemini or Groq API key to analyze photos and files.');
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
    difficulty: appState.settings.difficulty,
    readLinks: appState.settings.readLinks !== false
  });
  const send = () => fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${appState.auth.access_token}`
    },
    body
  });
  const TRANSIENT = ['AI_RATE_LIMITED', 'AI_PROVIDER_KEYS_FAILED', 'AI_TIMEOUT'];
  const once = async () => {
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
      const failure = new Error([502, 503, 504].includes(response.status)
        ? 'The AI took too long. Please try again.'
        : 'The AI API returned an unreadable response.');
      failure.retry = [502, 503, 504].includes(response.status);
      throw failure;
    }
    if (!response.ok) {
      const failure = new Error(result.error || `AI request failed with status ${response.status}.`);
      failure.code = result.code;
      failure.retry = TRANSIENT.includes(result.code);
      throw failure;
    }
    if (result.usage) {
      appState.usage = result.usage;
      updateUserDisplay();
    }
    return { demo: false, data: result };
  };
  // When every AI server is busy at the same moment, wait and try again by itself (up to 2 times)
  // so a short rush never shows an error to the user.
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await once();
    } catch (error) {
      if (!error.retry || attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2500 * (attempt + 1)));
    }
  }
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
    <button class="vp-install${deferredInstall ? '' : ' hidden'}" data-install id="vp-install" type="button"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M8 11l4 4 4-4"/><path d="M5 20h14"/></svg> Install app</button>
    <div class="vp-user-card">
    <div class="vp-avatar">V</div>
    <div class="vp-user-details"><strong id="vp-user-name">Demo mode</strong><small id="vp-user-email">AI sign-in required</small></div>
    <button class="vp-auth-action" id="vp-auth-action" type="button">Sign in</button>
    <button class="vp-gear" data-target="#/settings" aria-label="Settings"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg></button>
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
  const used = flatMedia().length;
  if (used >= MAX_FILES) {
    window.VP.say(`You can attach up to ${MAX_FILES} items.`);
    return true;
  }
  const id = makeId('att');
  try {
    if (isImage) {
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
  recognition.lang = speechLang('');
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
  <button class="vp-pop-item" data-target="#/store">AI Store</button>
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
  greeting.innerHTML = `Good ${getGreeting()}, ${escapeHTML(appState.settings.displayName || 'there')}.<br>How can I help you today?`;
  homeHint.style.display = 'block';
  chatList.innerHTML = '';
  chatList.classList.remove('has-messages');
  document.body.classList.remove('in-chat');
}

// ---------- small helpers: icons, copy, haptics, confirm dialog, notifications, speech ----------
const ICON = {
  copy: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="3"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  speaker: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5v5h4l5 4v-13l-5 4H4Z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/></svg>',
  stop: '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
  trash: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
  chevron: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>'
};

const SI = {"profile": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"8\" r=\"4\"/><path d=\"M4 21a8 8 0 0 1 16 0\"/></svg>", "usage": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M5 20V10M12 20V4M19 20v-7\"/></svg>", "preferences": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 7h10M18 7h2M4 17h2M10 17h10\"/><circle cx=\"16\" cy=\"7\" r=\"2\"/><circle cx=\"8\" cy=\"17\" r=\"2\"/></svg>", "capabilities": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z\"/><path d=\"M19 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7Z\"/></svg>", "permissions": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"5\" y=\"11\" width=\"14\" height=\"10\" rx=\"2\"/><path d=\"M8 11V8a4 4 0 0 1 8 0v3\"/></svg>", "voice": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 9.5v5h4l5 4v-13l-5 4H4Z\"/><path d=\"M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11\"/></svg>", "haptics": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"8\" y=\"3\" width=\"8\" height=\"18\" rx=\"2\"/><path d=\"M4 8v8M20 8v8\"/></svg>", "notifications": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M6 16v-5a6 6 0 0 1 12 0v5l2 2H4Z\"/><path d=\"M10 21h4\"/></svg>", "focus": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"13\" r=\"8\"/><path d=\"M12 9v4l3 2M9 3h6\"/></svg>", "privacy": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6Z\"/></svg>", "sharing": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 15V4M8 8l4-4 4 4\"/><path d=\"M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6\"/></svg>", "download": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 4v11M8 11l4 4 4-4\"/><path d=\"M5 20h14\"/></svg>", "trash": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3\"/></svg>", "warn": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 4 2.5 20h19Z\"/><path d=\"M12 10v4M12 17v.5\"/></svg>", "phone": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"7\" y=\"2.5\" width=\"10\" height=\"19\" rx=\"2.5\"/><path d=\"M11 18h2\"/></svg>", "chat": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 5h16v11H9l-5 4Z\"/></svg>", "logout": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9\"/></svg>", "login": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l4 4-4 4M14 12H4\"/></svg>", "gear": "<svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1\"/></svg>", "play": "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"currentColor\" stroke=\"none\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M8 5v14l11-7Z\"/></svg>", "dl_small": "<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 4v11M8 11l4 4 4-4\"/><path d=\"M5 20h14\"/></svg>"};

function haptic(ms = 10) {
  if (appState.settings.haptics === false) return;
  try { navigator.vibrate?.(ms); } catch (error) { /* ignore */ }
}
document.addEventListener('click', (event) => { if (event.target.closest('button')) haptic(8); }, true);

async function copyText(text, message = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.appendChild(helper);
    helper.select();
    try { document.execCommand('copy'); } catch (copyError) { /* ignore */ }
    helper.remove();
  }
  window.VP.say(message);
}

function askConfirm({ title, text = '', ok = 'Delete', danger = true }) {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'vp-dialog-wrap';
    box.innerHTML = `<div class="vp-dialog" role="alertdialog" aria-modal="true">
      <h3>${escapeHTML(title)}</h3>${text ? `<p>${escapeHTML(text)}</p>` : ''}
      <div class="vp-dialog-btns"><button type="button" data-r="0">Cancel</button><button type="button" data-r="1" class="${danger ? 'danger' : 'primary'}">${escapeHTML(ok)}</button></div>
    </div>`;
    const done = (value) => { box.remove(); resolve(value); };
    box.addEventListener('click', (event) => {
      event.stopPropagation();
      const button = event.target.closest('[data-r]');
      if (button) done(button.dataset.r === '1');
      else if (event.target === box) done(false);
    });
    document.body.appendChild(box);
  });
}

async function notifyDone(title, body = '') {
  if (!appState.settings.notifications || !document.hidden) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const registration = await navigator.serviceWorker?.ready;
    const options = { body, icon: '/assets/icon-192.png', badge: '/assets/icon-192.png', tag: 'vp-done' };
    if (registration) await registration.showNotification(title, options);
    else new Notification(title, options);
  } catch (error) { /* ignore */ }
}

const speaking = { index: null };
function plainForSpeech(markdown) {
  return String(markdown)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\$[^$\n]+\$/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' link ')
    .replace(/[*_#>`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
function speechLang(text) {
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
  const chosen = appState.settings.voiceLang;
  if (chosen && chosen !== 'auto') return chosen;
  return appState.settings.language === 'Hindi' ? 'hi-IN' : 'en-IN';
}
function stopSpeaking() {
  try { window.speechSynthesis?.cancel(); } catch (error) { /* ignore */ }
  const wasSpeaking = speaking.index;
  speaking.index = null;
  return wasSpeaking;
}
function speakMessage(markdown, index) {
  if (!('speechSynthesis' in window)) { window.VP.say('Read aloud is not supported in this browser.'); return; }
  const wasIndex = stopSpeaking();
  if (wasIndex === index && index !== -1) { refreshSpeakButtons(); return; }
  const text = plainForSpeech(markdown);
  if (!text) return;
  // Chrome on Android stops long utterances, so the text is read in sentence-sized pieces.
  const pieces = text.match(/[^.!?।\n]+[.!?।]?/g) || [text];
  const chunks = [];
  let current = '';
  for (const piece of pieces) {
    if ((current + piece).length > 170 && current) { chunks.push(current); current = piece; } else current += piece;
  }
  if (current.trim()) chunks.push(current);
  speaking.index = index;
  chunks.forEach((chunk, position) => {
    const utterance = new SpeechSynthesisUtterance(chunk.trim());
    utterance.lang = speechLang(chunk);
    utterance.rate = Number(appState.settings.voiceRate) || 1;
    if (position === chunks.length - 1) {
      utterance.onend = utterance.onerror = () => { if (speaking.index === index) { speaking.index = null; refreshSpeakButtons(); } };
    }
    window.speechSynthesis.speak(utterance);
  });
  refreshSpeakButtons();
}
function refreshSpeakButtons() {
  chatList.querySelectorAll('[data-msg-act="speak"]').forEach((button) => {
    const on = Number(button.dataset.i) === speaking.index;
    button.classList.toggle('on', on);
    button.innerHTML = on ? ICON.stop : ICON.speaker;
  });
}

function activeMessages() {
  const chat = appState.chats.find((item) => item.id === appState.activeChatId);
  return [...(chat ? (chat.messages || [
    { role: 'user', content: chat.message },
    { role: 'assistant', content: chat.reply }
  ]) : [])];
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
  const messages = activeMessages();
  if (pending) messages.push({ role: 'user', content: pending.message });
  const lastIndex = messages.length - 1;
  const showActions = appState.settings.msgActions !== false;
  const actions = (index, role) => (showActions ? `<div class="vp-msg-actions ${role}">
      <button type="button" data-msg-act="copy" data-i="${index}" aria-label="Copy">${ICON.copy}</button>
      ${role === 'assistant' ? `<button type="button" data-msg-act="speak" data-i="${index}" aria-label="Read aloud" class="${speaking.index === index ? 'on' : ''}">${speaking.index === index ? ICON.stop : ICON.speaker}</button>` : ''}
    </div>` : '');
  chatList.innerHTML = messages.map((message, index) => message.role === 'assistant'
    ? `<div class="vp-message vp-message-assistant"><div class="vp-col"><div class="vp-bubble assistant vp-md">${window.renderMarkdown(appState.reveal && index === lastIndex && !pending ? revealText(appState.reveal) : message.content)}</div>${actions(index, 'assistant')}</div></div>`
    : `<div class="vp-message vp-message-user"><div class="vp-col"><div class="vp-bubble user">${escapeHTML(message.content)}</div>${actions(index, 'user')}</div></div>`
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
    <div class="vp-chat-row ${chat.id === appState.activeChatId ? 'active' : ''}">
      <button class="vp-chat-item ${chat.id === appState.activeChatId ? 'active' : ''}" data-chat-id="${escapeHTML(chat.id)}">
        <span>${escapeHTML(clampText(chat.message || 'Untitled chat'))}</span>
      </button>
      <button class="vp-chat-del" type="button" data-del-chat="${escapeHTML(chat.id)}" aria-label="Delete chat">${ICON.trash}</button>
    </div>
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
  const typing = appState.settings.typing !== false;
  if (reply && typing) appState.reveal = { text: reply, pos: 0, last: performance.now(), raf: 0 };
  renderChatHistory();
  if (reply && typing) startReveal(reply);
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

function contentCardsHTML(content) {
  return `${content.sections.map((section, index) => `
    <div class="vp-content-card">
      <div class="vp-card-head">
        <h3>${escapeHTML(section.title)}</h3>
        <button type="button" class="vp-copy" data-copy-section="${index}" data-content-id="${escapeHTML(content.id)}" aria-label="Copy ${escapeHTML(section.title)}">${ICON.copy}<span>Copy</span></button>
      </div>
      <p>${escapeHTML(section.text)}</p>
    </div>`).join('')}
    <div class="vp-btn-row">
      <button class="vp-primary" type="button" data-copy-all="true" data-content-id="${escapeHTML(content.id)}">Copy all</button>
      <button class="vp-primary dark" type="button" data-action="download-content" data-content-id="${escapeHTML(content.id)}">Download outline</button>
    </div>`;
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
      ${contentCardsHTML(content)}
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
  if ((mode === 'short' || mode === 'long' || mode === 'quiz') && appState.attachments.some((item) => item.kind === 'video')) {
    appState.attachments = appState.attachments.filter((item) => item.kind !== 'video');
    renderAttachmentBar();
    window.VP.say('Video frames work in Chat. Photos and PDFs stay attached.');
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
    const hasFiles = flatMedia().length > 0;
    if (!cleaned && !hasFiles) {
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
          attachments: flatMedia().length ? flatMedia() : undefined
        });
        if (result.demo) {
          renderQuizMock('Quiz from prompt', cleaned, Number(appState.settings.quizQuestions || 30));
          window.VP.say(result.reason);
        } else {
          saveQuiz(result.data);
          clearImageAttachment();
          notifyDone('Your quiz is ready', result.data.title);
          window.VP.say(`Generated with ${result.data.provider}`);
        }
        return true;
      }
      if (selectedMode === 'short' || selectedMode === 'long') {
        const result = await requestAI('/api/content-generate', {
          prompt: cleaned || undefined,
          kind: selectedMode,
          attachments: flatMedia().length ? flatMedia() : undefined
        });
        if (result.demo) {
          renderContentMock(selectedMode, cleaned);
          window.VP.say(result.reason);
        } else {
          renderContent(result.data);
          clearImageAttachment();
          notifyDone('Your content is ready', result.data.title);
          window.VP.say(`Generated with ${result.data.provider}`);
        }
        return true;
      }

      const existingChat = appState.chats.find((item) => item.id === appState.activeChatId) || null;
      const media = flatMedia();
      const attachedNames = appState.attachments.map((item) => item.name);
      const question = cleaned || 'Analyze the attached file(s) and explain or solve what is in them.';
      const shown = attachedNames.length ? `Attached: ${attachedNames.join(', ')}\n${cleaned}`.trim() : cleaned;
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
        notifyDone('VidPrep AI replied', result.data.reply.slice(0, 90));
        if (appState.settings.autoSpeak) speakMessage(result.data.reply, -1);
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function serverDelete(action, payload = {}) {
  if (!appState.auth?.access_token) return; // nothing is stored on the server for guests
  await authenticatedPost('/api/history', { action, ...payload });
}

async function deleteChat(chatId) {
  const chat = appState.chats.find((item) => item.id === chatId);
  if (!chat) return;
  const ok = await askConfirm({ title: 'Delete this chat?', text: 'This removes it permanently from your account. It cannot be undone.' });
  if (!ok) return;
  try {
    if (chat.serverId && UUID_RE.test(chat.serverId)) await serverDelete('delete-chat', { id: chat.serverId });
  } catch (error) {
    console.error('Unable to delete the chat', error);
    window.VP.say('Could not delete the chat. Check your connection and try again.');
    return;
  }
  appState.chats = appState.chats.filter((item) => item.id !== chatId);
  persistState();
  if (appState.activeChatId === chatId) {
    stopSpeaking();
    appState.activeChatId = null;
    renderEmptyHome();
  }
  updateDrawer(drawer.querySelector('#vpSearch').value);
  window.VP.say('Chat deleted');
}

async function deleteLibraryItem(kind, id) {
  const ok = await askConfirm({ title: `Delete this ${kind === 'quiz' ? 'quiz' : 'content'}?`, text: 'This removes it permanently from your account.' });
  if (!ok) return;
  try {
    if (UUID_RE.test(id)) await serverDelete(kind === 'quiz' ? 'delete-quiz' : 'delete-content', { id });
  } catch (error) {
    console.error('Unable to delete the item', error);
    window.VP.say('Could not delete. Check your connection and try again.');
    return;
  }
  const listKey = kind === 'quiz' ? 'vp_quizzes' : 'vp_contents';
  localStorage.setItem(listKey, JSON.stringify(readStorage(listKey, []).filter((item) => item.id !== id)));
  localStorage.removeItem(`${kind === 'quiz' ? 'vp_quiz_' : 'vp_content_'}${id}`);
  localStorage.removeItem(`vp_quiz_answers_${id}`);
  bindHashRoutes();
  window.VP.say('Deleted');
}

async function deleteEverything(scope) {
  const labels = { chats: 'all chats', quizzes: 'all quiz history', contents: 'all content history', everything: 'ALL your chats, quizzes and content' };
  const ok = await askConfirm({ title: `Delete ${labels[scope]}?`, text: 'This is permanent and cannot be undone.', ok: 'Delete forever' });
  if (!ok) return;
  try {
    await serverDelete('delete-all', { scope });
  } catch (error) {
    console.error('Unable to delete the history', error);
    window.VP.say('Could not delete. Check your connection and try again.');
    return;
  }
  if (scope === 'chats' || scope === 'everything') {
    stopSpeaking();
    appState.chats = [];
    appState.activeChatId = null;
    persistState();
    renderEmptyHome();
    updateDrawer();
  }
  for (const [listKey, itemPrefix, wanted] of [['vp_quizzes', 'vp_quiz_', 'quizzes'], ['vp_contents', 'vp_content_', 'contents']]) {
    if (scope !== wanted && scope !== 'everything') continue;
    for (const item of readStorage(listKey, [])) {
      localStorage.removeItem(`${itemPrefix}${item.id}`);
      localStorage.removeItem(`vp_quiz_answers_${item.id}`);
    }
    localStorage.setItem(listKey, '[]');
  }
  window.VP.say('Deleted');
}

// ---------- focus timer ----------
let focusTicker = null;
function focusRemaining() {
  const end = Number(localStorage.getItem('vp_focus_end') || 0);
  return end ? end - Date.now() : 0;
}
function checkFocusDone() {
  const end = Number(localStorage.getItem('vp_focus_end') || 0);
  if (!end || end > Date.now()) return;
  localStorage.removeItem('vp_focus_end');
  window.VP.say('Focus session finished. Take a short break!');
  try { navigator.vibrate?.([200, 100, 200]); } catch (error) { /* ignore */ }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    navigator.serviceWorker?.ready.then((registration) => registration.showNotification('Focus session finished', {
      body: 'Great work! Take a short break.', icon: '/assets/icon-192.png', tag: 'vp-focus'
    })).catch(() => {});
  }
}
document.addEventListener('visibilitychange', checkFocusDone);
setInterval(checkFocusDone, 5000);
checkFocusDone();

// ---------- settings pages (list like a phone settings screen, each row opens its own page) ----------
const SETTING_ROWS = [
  { key: 'profile', icon: SI.profile, title: 'Profile' },
  { key: 'usage', icon: SI.usage, title: 'Usage & plan' },
  { key: 'preferences', icon: SI.preferences, title: 'Preferences' },
  { key: 'capabilities', icon: SI.capabilities, title: 'Capabilities' },
  { key: 'permissions', icon: SI.permissions, title: 'Permissions' },
  { key: 'font', icon: 'Aa', title: 'Font style' },
  { key: 'voice', icon: SI.voice, title: 'Voice' },
  { key: 'haptics', icon: SI.haptics, title: 'Haptic feedback', toggle: true },
  { key: 'notifications', icon: SI.notifications, title: 'Notifications' },
  { key: 'focus', icon: SI.focus, title: 'Time & focus' },
  { key: 'privacy', icon: SI.privacy, title: 'Privacy & data' },
  { key: 'sharing', icon: SI.sharing, title: 'Sharing' }
];
const CAPABILITY_TOGGLES = [
  ['readLinks', 'Read links', 'Open web pages and YouTube links you paste'],
  ['typing', 'Typing animation', 'Answers appear word by word'],
  ['msgActions', 'Copy & speaker buttons', 'Show them under every message'],
  ['autoSpeak', 'Read answers aloud', 'Speak each new answer automatically']
];
const FONT_LABEL = { default: 'Default', system: 'System', serif: 'Serif' };

function settingValue(key) {
  const st = appState.settings;
  switch (key) {
    case 'profile': return st.displayName || appState.auth?.user?.email || 'Guest';
    case 'usage': return appState.usage ? `${appState.usage.used}/${appState.usage.limit} today` : 'Free plan';
    case 'preferences': return `${st.language} · ${st.length}`;
    case 'capabilities': return `${CAPABILITY_TOGGLES.filter(([k]) => st[k] !== false && (k !== 'autoSpeak' || st.autoSpeak)).length} enabled`;
    case 'font': return FONT_LABEL[st.font] || 'Default';
    case 'voice': return st.voiceRate === '1' ? 'Normal speed' : `${st.voiceRate}x speed`;
    case 'notifications': return st.notifications ? 'On' : 'Off';
    case 'focus': return focusRemaining() > 0 ? 'Running' : '25 min sessions';
    default: return '';
  }
}

const backBtn = (to) => `<button class="vp-back" data-target="${to}" aria-label="Back">←</button>`;
const switchRow = (key, title, hint, on) => `<label class="vp-switch-row"><span><strong>${title}</strong>${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" class="vp-switch" data-toggle="${key}" ${on ? 'checked' : ''}><i></i></label>`;
const choiceRow = (key, value, label, current, hint = '') => `<button type="button" class="vp-choice ${String(current) === String(value) ? 'on' : ''}" data-set="${key}" data-val="${value}"><span><strong>${label}</strong>${hint ? `<small>${hint}</small>` : ''}</span><b>✓</b></button>`;

function settingsMainHTML() {
  const user = appState.auth?.user;
  const usage = appState.usage;
  const pct = usage ? Math.min(100, Math.round(usage.used / usage.limit * 100)) : 0;
  return `<div class="vp-screen-card vp-settings-page">
    <div class="vp-screen-head"><button class="vp-back" data-close="true" aria-label="Back">←</button><h2>Settings</h2></div>
    <div class="vp-acct"><strong>${escapeHTML(user?.email || 'Not signed in')}</strong><span class="vp-pill">Free</span></div>
    <div class="vp-plan-card"><strong>Daily AI usage</strong>
      <div class="vp-progress-bar"><span style="width:${pct}%"></span></div>
      <small>${usage ? `${usage.used} of ${usage.limit} requests used today` : 'Sign in to see your usage'}</small></div>
    <div class="vp-set-list">${SETTING_ROWS.map((row) => row.toggle
      ? `<label class="vp-set-row"><span class="vp-set-ic">${row.icon}</span><span class="vp-set-t"><strong>${row.title}</strong></span><input type="checkbox" class="vp-switch" data-toggle="${row.key}" ${appState.settings[row.key] !== false ? 'checked' : ''}><i></i></label>`
      : `<button type="button" class="vp-set-row" data-target="#/settings/${row.key}"><span class="vp-set-ic">${row.icon}</span><span class="vp-set-t"><strong>${row.title}</strong><small>${escapeHTML(settingValue(row.key))}</small></span>${ICON.chevron}</button>`).join('')}
    </div>
    <div class="vp-set-list">
      ${appState.auth ? `<button type="button" class="vp-set-row danger" data-action="logout"><span class="vp-set-ic">${SI.logout}</span><span class="vp-set-t"><strong>Log out</strong></span></button>`
        : `<button type="button" class="vp-set-row" data-target="#/auth"><span class="vp-set-ic">${SI.login}</span><span class="vp-set-t"><strong>Sign in</strong></span></button>`}
    </div>
  </div>`;
}

function permStatusText(state) { return state === 'granted' ? 'Allowed' : state === 'denied' ? 'Blocked in browser settings' : 'Not asked yet'; }

function settingsPageHTML(key) {
  const st = appState.settings;
  const head = (title) => `<div class="vp-screen-head">${backBtn('#/settings')}<h2>${title}</h2></div>`;
  let body = '';
  let title = (SETTING_ROWS.find((row) => row.key === key) || {}).title || 'Settings';
  if (key === 'profile') {
    body = `<div class="vp-settings-card">
      <label>Display name<input id="vp-name" type="text" maxlength="30" value="${escapeHTML(st.displayName || '')}" placeholder="Your name"></label>
      <label>Email<input type="text" value="${escapeHTML(appState.auth?.user?.email || 'Not signed in')}" disabled></label>
      <button class="vp-primary" type="button" data-action="save-name">Save name</button></div>
      ${appState.auth ? `<div class="vp-settings-card"><strong>Change password</strong>
        <label>New password<input id="vp-newpw" type="password" minlength="6" autocomplete="new-password" placeholder="At least 6 characters"></label>
        <button class="vp-primary dark" type="button" data-action="change-password">Update password</button></div>` : ''}`;
  } else if (key === 'usage') {
    const usage = appState.usage;
    const reset = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1));
    body = `<div class="vp-plan-card"><strong>Free plan</strong>
      <div class="vp-progress-bar"><span style="width:${usage ? Math.min(100, usage.used / usage.limit * 100) : 0}%"></span></div>
      <small>${usage ? `${usage.used} of ${usage.limit} AI requests used today` : 'Sign in to see your usage'}</small>
      <small>Resets daily at ${reset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (your local time)</small></div>
      <div class="vp-plan-card"><strong>Chat, quiz and content</strong><small>Every chat message, quiz and content generation counts as 1 request. A failed request is never counted.</small></div>`;
  } else if (key === 'preferences') {
    const sel = (id, label, options, cur) => `<label>${label}<select id="${id}">${options.map((o) => `<option ${String(cur) === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
    body = `<div class="vp-settings-card">
      ${sel('vp-setting-language', 'Reply language', ['Auto', 'Hinglish', 'English', 'Hindi'], st.language)}
      ${sel('vp-setting-length', 'Length', ['Short', 'Normal', 'Detailed'], st.length)}
      ${sel('vp-setting-quiz-questions', 'Quiz questions', ['10', '30', '40'], st.quizQuestions)}
      ${sel('vp-setting-difficulty', 'Difficulty', ['Easy', 'Medium', 'Hard'], st.difficulty)}
      <button class="vp-primary" type="button" data-action="save-prefs">Save preferences</button></div>`;
  } else if (key === 'capabilities') {
    body = `<div class="vp-set-list">${CAPABILITY_TOGGLES.map(([k, t, h]) => switchRow(k, t, h, k === 'autoSpeak' ? st.autoSpeak : st[k] !== false)).join('')}</div>
      <div class="vp-plan-card"><strong>Always on</strong><small>Photo, PDF and video analysis · Voice typing · Quiz and content from links, photos and notes</small></div>`;
  } else if (key === 'permissions') {
    body = `<div class="vp-set-list" id="vp-perms">
      <div class="vp-perm"><span><strong>Microphone</strong><small id="perm-mic">Checking…</small></span><button type="button" class="vp-mini" data-action="perm-mic">Allow</button></div>
      <div class="vp-perm"><span><strong>Notifications</strong><small id="perm-notif">Checking…</small></span><button type="button" class="vp-mini" data-action="perm-notif">Allow</button></div>
      <div class="vp-perm"><span><strong>Keep my data on this device</strong><small id="perm-store">Checking…</small></span><button type="button" class="vp-mini" data-action="perm-store">Allow</button></div>
    </div><div class="vp-plan-card"><small>If a permission is blocked, open the browser's site settings for this app and allow it there.</small></div>`;
  } else if (key === 'font') {
    body = `<div class="vp-set-list">${['default', 'system', 'serif'].map((v) => choiceRow('font', v, FONT_LABEL[v], st.font)).join('')}</div>
      <div class="vp-plan-card"><strong>Chat text size</strong></div>
      <div class="vp-set-list">${[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']].map(([v, l]) => choiceRow('fontSize', v, l, st.fontSize)).join('')}</div>`;
  } else if (key === 'voice') {
    body = `<div class="vp-plan-card"><strong>Voice language</strong></div>
      <div class="vp-set-list">${[['auto', 'Automatic'], ['en-IN', 'English (India)'], ['hi-IN', 'Hindi']].map(([v, l]) => choiceRow('voiceLang', v, l, st.voiceLang)).join('')}</div>
      <div class="vp-plan-card"><strong>Speaking speed</strong></div>
      <div class="vp-set-list">${[['0.8', 'Slow'], ['1', 'Normal'], ['1.2', 'Fast'], ['1.4', 'Very fast']].map(([v, l]) => choiceRow('voiceRate', v, l, st.voiceRate)).join('')}</div>
      <button class="vp-primary" type="button" data-action="test-voice">Test voice</button>`;
  } else if (key === 'notifications') {
    body = `<div class="vp-set-list">${switchRow('notifications', 'Notify me when answers are ready', 'Only while the app is in the background', st.notifications)}</div>
      <button class="vp-primary dark" type="button" data-action="test-notif">Send a test notification</button>`;
  } else if (key === 'focus') {
    const remaining = focusRemaining();
    body = `<div class="vp-plan-card vp-focus"><strong id="vp-focus-time">${remaining > 0 ? '' : 'Study focus timer'}</strong>
      <small>${remaining > 0 ? 'Stay focused. You will be told when time is up.' : 'Pick a length and study without distractions.'}</small></div>
      ${remaining > 0 ? '<button class="vp-primary dark" type="button" data-action="focus-stop">Stop timer</button>'
        : `<div class="vp-set-list">${[15, 25, 45, 60].map((m) => `<button type="button" class="vp-choice" data-action="focus-start" data-min="${m}"><span><strong>${m} minutes</strong></span><b>${SI.play}</b></button>`).join('')}</div>`}`;
  } else if (key === 'privacy') {
    body = `<div class="vp-plan-card"><small>Your chats, quizzes and content belong to you and are visible only to your account. Deleting is permanent.</small></div>
      <div class="vp-set-list">
        <button type="button" class="vp-set-row" data-action="export-data"><span class="vp-set-ic">${SI.download}</span><span class="vp-set-t"><strong>Download my data</strong><small>Chats, quizzes and content as a file</small></span></button>
        <button type="button" class="vp-set-row danger" data-action="delete-scope" data-scope="chats"><span class="vp-set-ic">${SI.trash}</span><span class="vp-set-t"><strong>Delete all chats</strong></span></button>
        <button type="button" class="vp-set-row danger" data-action="delete-scope" data-scope="quizzes"><span class="vp-set-ic">${SI.trash}</span><span class="vp-set-t"><strong>Delete quiz history</strong></span></button>
        <button type="button" class="vp-set-row danger" data-action="delete-scope" data-scope="contents"><span class="vp-set-ic">${SI.trash}</span><span class="vp-set-t"><strong>Delete content history</strong></span></button>
        <button type="button" class="vp-set-row danger" data-action="delete-scope" data-scope="everything"><span class="vp-set-ic">${SI.warn}</span><span class="vp-set-t"><strong>Delete everything</strong></span></button>
      </div>`;
  } else if (key === 'sharing') {
    body = `<div class="vp-set-list">
      <button type="button" class="vp-set-row" data-action="share-app"><span class="vp-set-ic">${SI.phone}</span><span class="vp-set-t"><strong>Share VidPrep AI</strong><small>Send the app link to friends</small></span></button>
      <button type="button" class="vp-set-row" data-action="share-chat"><span class="vp-set-ic">${SI.chat}</span><span class="vp-set-t"><strong>Share current chat</strong><small>Send the open chat as text</small></span></button>
      <button type="button" class="vp-set-row" data-action="install-app"><span class="vp-set-ic">${SI.download}</span><span class="vp-set-t"><strong>Install app</strong><small>Add VidPrep AI to your home screen</small></span></button></div>`;
  }
  return `<div class="vp-screen-card vp-settings-page">${head(title)}${body}</div>`;
}

async function refreshPermissionLabels() {
  const set = (id, text, hide) => { const el = document.getElementById(id); if (el) { el.textContent = text; const btn = el.closest('.vp-perm')?.querySelector('button'); if (btn) btn.style.display = hide ? 'none' : ''; } };
  try { const mic = await navigator.permissions?.query({ name: 'microphone' }); set('perm-mic', permStatusText(mic?.state), mic?.state === 'granted'); } catch (error) { set('perm-mic', 'Asked when you use voice typing', false); }
  set('perm-notif', typeof Notification === 'undefined' ? 'Not supported here' : permStatusText(Notification.permission), typeof Notification === 'undefined' || Notification.permission === 'granted');
  try { const persisted = await navigator.storage?.persisted?.(); set('perm-store', persisted ? 'Allowed' : 'Not asked yet', persisted); } catch (error) { set('perm-store', 'Not supported here', true); }
}

function renderSettings(key) {
  screenLayer.className = 'vp-screen-layer full';
  screenLayer.innerHTML = key ? settingsPageHTML(key) : settingsMainHTML();
  screenLayer.scrollTop = 0;
  if (key === 'permissions') refreshPermissionLabels();
  if (key === 'usage' && appState.auth) {
    authenticatedGet('/api/usage').then((r) => { appState.usage = r.usage; updateUserDisplay(); if (location.hash === '#/settings/usage') renderSettings('usage'); }).catch(() => {});
  }
  clearInterval(focusTicker);
  if (key === 'focus' && focusRemaining() > 0) {
    const tick = () => {
      const left = focusRemaining();
      const el = document.getElementById('vp-focus-time');
      if (!el || left <= 0) { clearInterval(focusTicker); if (left <= 0 && location.hash === '#/settings/focus') renderSettings('focus'); return; }
      const m = Math.floor(left / 60000); const sec = Math.floor((left % 60000) / 1000);
      el.textContent = `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
      el.classList.add('vp-big');
    };
    tick();
    focusTicker = setInterval(tick, 1000);
  }
}

async function handleSettingsAction(action, el) {
  const st = appState.settings;
  if (action === 'logout') {
    if (await askConfirm({ title: 'Log out?', text: 'You can sign in again any time.', ok: 'Log out', danger: true })) {
      screenLayer.className = 'vp-screen-layer hidden'; screenLayer.innerHTML = ''; location.hash = ''; signOut();
    }
  } else if (action === 'save-name') {
    window.VP.saveSettings({ displayName: document.getElementById('vp-name').value.trim() });
    window.VP.say('Name saved');
    if (!appState.activeChatId) renderEmptyHome();
  } else if (action === 'change-password') {
    const password = document.getElementById('vp-newpw').value;
    if (password.length < 6) { window.VP.say('Use at least 6 characters.'); return; }
    try {
      const config = await publicConfigPromise;
      await refreshAuthIfNeeded(config);
      const response = await fetch(`${config.supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', apikey: config.supabaseAnonKey, Authorization: `Bearer ${appState.auth.access_token}` },
        body: JSON.stringify({ password })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.msg || result.message || 'Could not change the password.');
      document.getElementById('vp-newpw').value = '';
      window.VP.say('Password updated');
    } catch (error) { window.VP.say(error.message); }
  } else if (action === 'save-prefs') {
    window.VP.saveSettings({
      language: document.getElementById('vp-setting-language').value,
      length: document.getElementById('vp-setting-length').value,
      quizQuestions: document.getElementById('vp-setting-quiz-questions').value,
      difficulty: document.getElementById('vp-setting-difficulty').value
    });
    window.VP.say('Preferences saved');
  } else if (action === 'perm-mic') {
    try { const stream = await navigator.mediaDevices.getUserMedia({ audio: true }); stream.getTracks().forEach((t) => t.stop()); } catch (error) { window.VP.say('Microphone was not allowed.'); }
    refreshPermissionLabels();
  } else if (action === 'perm-notif') {
    if (typeof Notification !== 'undefined') await Notification.requestPermission();
    refreshPermissionLabels();
  } else if (action === 'perm-store') {
    try { await navigator.storage.persist(); } catch (error) { /* ignore */ }
    refreshPermissionLabels();
  } else if (action === 'test-voice') {
    speakMessage('Hello! I am VidPrep AI. This is how I will read your answers. Namaste!', -1);
  } else if (action === 'test-notif') {
    if (typeof Notification === 'undefined') { window.VP.say('Notifications are not supported here.'); return; }
    if (Notification.permission !== 'granted') await Notification.requestPermission();
    if (Notification.permission !== 'granted') { window.VP.say('Allow notifications in your browser first.'); return; }
    const registration = await navigator.serviceWorker?.ready;
    registration?.showNotification('VidPrep AI', { body: 'Notifications are working.', icon: '/assets/icon-192.png' });
  } else if (action === 'focus-start') {
    localStorage.setItem('vp_focus_end', String(Date.now() + Number(el.dataset.min) * 60000));
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission();
    renderSettings('focus');
  } else if (action === 'focus-stop') {
    localStorage.removeItem('vp_focus_end');
    renderSettings('focus');
  } else if (action === 'export-data') {
    const data = {
      exportedAt: new Date().toISOString(),
      chats: appState.chats.map(({ message, messages, createdAt }) => ({ title: message, createdAt, messages })),
      quizzes: readStorage('vp_quizzes', []).map((i) => readStorage(`vp_quiz_${i.id}`, null)).filter(Boolean),
      contents: readStorage('vp_contents', []).map((i) => readStorage(`vp_content_${i.id}`, null)).filter(Boolean)
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'vidprep-ai-data.json'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else if (action === 'delete-scope') {
    await deleteEverything(el.dataset.scope);
  } else if (action === 'share-app') {
    const url = location.origin;
    if (navigator.share) { try { await navigator.share({ title: 'VidPrep AI', text: 'Study smarter with VidPrep AI: chat, quizzes and video scripts.', url }); } catch (error) { /* cancelled */ } }
    else await copyText(url, 'App link copied');
  } else if (action === 'share-chat') {
    const messages = activeMessages();
    if (!messages.length) { window.VP.say('Open a chat first.'); return; }
    const text = messages.map((m) => `${m.role === 'user' ? 'Me' : 'VidPrep AI'}: ${m.content}`).join('\n\n');
    if (navigator.share) { try { await navigator.share({ title: 'VidPrep AI chat', text }); } catch (error) { /* cancelled */ } }
    else await copyText(text, 'Chat copied');
  } else if (action === 'install-app') {
    promptInstall();
  }
}

// switches and choices inside settings pages
screenLayer.addEventListener('change', async (event) => {
  const toggle = event.target.closest('[data-toggle]');
  if (!toggle) return;
  const key = toggle.dataset.toggle;
  if (key === 'notifications' && toggle.checked) {
    if (typeof Notification === 'undefined') { toggle.checked = false; window.VP.say('Notifications are not supported here.'); return; }
    if (Notification.permission !== 'granted') await Notification.requestPermission();
    if (Notification.permission !== 'granted') { toggle.checked = false; window.VP.say('Allow notifications in your browser first.'); return; }
  }
  window.VP.saveSettings({ [key]: toggle.checked });
  if (key === 'haptics' && toggle.checked) { try { navigator.vibrate?.(30); } catch (error) { /* ignore */ } }
  if (key === 'msgActions') renderChatHistory();
});
screenLayer.addEventListener('click', (event) => {
  const choice = event.target.closest('[data-set]');
  if (choice) {
    window.VP.saveSettings({ [choice.dataset.set]: choice.dataset.val });
    applyAppearance();
    renderSettings(location.hash.split('/')[2]);
    return;
  }
  const act = event.target.closest('[data-action]');
  if (act && screenLayer.querySelector('.vp-settings-page')) {
    event.stopPropagation();
    void handleSettingsAction(act.dataset.action, act);
  }
}, true);

// ---------- AI Store: browse AI apps, each opens its real Google Play page ----------
const PLAY = (id, q) => (id ? `https://play.google.com/store/apps/details?id=${id}` : `https://play.google.com/store/search?q=${encodeURIComponent(q)}&c=apps`);
const STORE_TOOLS = [
  { id: 'claude', name: 'Claude', by: 'Anthropic', color: '#D97757', tag: 'AI assistant for writing, analysis and code', about: 'Claude is an AI assistant that helps you write, summarize, analyze documents, solve problems and write code. It handles long files and gives careful, detailed answers.', good: ['Long documents and PDFs', 'Writing and editing', 'Coding help'], url: PLAY('com.anthropic.claude') },
  { id: 'gemini', name: 'Gemini', by: 'Google', color: '#4285F4', tag: 'Google\'s AI assistant', about: 'Gemini is Google\'s AI assistant. Chat, ask questions, create images and get help across your Google apps.', good: ['Everyday questions', 'Image creation', 'Works with Google apps'], url: PLAY('com.google.android.apps.bard') },
  { id: 'chatgpt', name: 'ChatGPT', by: 'OpenAI', color: '#10A37F', tag: 'Chat, write, code and create images', about: 'ChatGPT answers questions, writes and edits text, helps with code and can talk to you using voice.', good: ['Answers and explanations', 'Writing and coding', 'Voice conversations'], url: PLAY('com.openai.chatgpt') },
  { id: 'perplexity', name: 'Perplexity', by: 'Perplexity AI', color: '#20808D', tag: 'AI search with sources', about: 'Perplexity is an AI search app. It answers your question in plain language and shows the sources it used.', good: ['Research with sources', 'Quick fact checking', 'Latest information'], url: PLAY('ai.perplexity.app.android') },
  { id: 'deepseek', name: 'DeepSeek', by: 'DeepSeek', color: '#4D6BFE', tag: 'Free AI chat with strong reasoning', about: 'DeepSeek is an AI chat assistant known for step-by-step reasoning, maths and coding help.', good: ['Reasoning and maths', 'Coding help', 'General chat'], url: PLAY('com.deepseek.chat') },
  { id: 'vn', name: 'VN', by: 'VN Video Editor', color: '#1b1b1b', tag: 'Free video editor', about: 'VN is a free video editor with a multi-track timeline, effects, music and templates. A great fit for making shorts and reels.', good: ['Shorts and reels', 'Multi-track timeline', 'Templates and effects'], url: PLAY('com.frontrow.vlog') },
  { id: 'grok', name: 'Grok', by: 'xAI', color: '#1b1b1b', tag: 'AI assistant from xAI', about: 'Grok is the AI assistant from xAI. It chats, answers questions and can use current information from X.', good: ['Current topics', 'General chat', 'Image creation'], url: PLAY('ai.x.grok') },
  { id: 'copilot', name: 'Copilot', by: 'Microsoft', color: '#7B61FF', tag: 'Microsoft\'s AI companion', about: 'Copilot is Microsoft\'s AI companion for chat, search, writing and creating images.', good: ['Chat and search', 'Writing help', 'Image creation'], url: PLAY('com.microsoft.copilot') },
  { id: 'ai-studio', name: 'AI Studio', by: 'Google', color: '#1A73E8', tag: 'Try Gemini and build with prompts', about: 'Google AI Studio lets you try Gemini models and build apps by describing what you want. The button opens a Play Store search so you can pick the right listing.', good: ['Try Gemini models', 'Build apps from prompts', 'Test prompts'], url: PLAY('', 'Google AI Studio') },
  { id: 'nova', name: 'Nova', by: 'AI assistant app', color: '#2b2b2b', tag: 'AI assistant for chat and writing', about: 'Nova is an AI assistant app for chat and writing help. The button opens a Play Store search so you can pick the right listing.', good: ['Chat', 'Writing help', 'Quick answers'], url: PLAY('', 'Nova AI') },
  { id: 'lovable', name: 'Lovable', by: 'Lovable', color: '#FF4F6D', tag: 'Build apps by chatting', about: 'Lovable builds apps and websites from a plain description. Tell it what you want and it creates it. The button opens a Play Store search so you can pick the right listing.', good: ['Websites and apps', 'No coding needed', 'Quick prototypes'], url: PLAY('', 'Lovable') },
  { id: 'canva', name: 'Canva', by: 'Canva', color: '#00A5B5', tag: 'Design with AI tools', about: 'Canva helps you design posters, thumbnails, presentations and videos, with AI tools to speed things up.', good: ['Thumbnails and posters', 'Presentations', 'Video editing'], url: PLAY('com.canva.editor') },
  { id: 'assistant', name: 'Assistant', by: 'Google', color: '#4285F4', tag: 'Google Assistant', about: 'Google Assistant helps with voice commands, reminders, timers, calls and smart home control.', good: ['Voice commands', 'Reminders and timers', 'Smart home'], url: PLAY('com.google.android.apps.googleassistant') },
  { id: 'flow', name: 'Flow', by: 'Google', color: '#6B4EFF', tag: 'AI video creation', about: 'Flow is Google\'s AI tool for making video clips from prompts. The button opens a Play Store search so you can pick the right listing.', good: ['Video from prompts', 'Short clips', 'Creative ideas'], url: PLAY('', 'Google Flow') },
  { id: 'replit', name: 'Replit', by: 'Replit', color: '#F26207', tag: 'Build and run code from your phone', about: 'Replit lets you write, run and publish code from your phone, with AI that helps you build apps.', good: ['Coding on mobile', 'AI coding help', 'Publish projects'], url: PLAY('com.replit.app') }
];
const SEARCH_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
const storeTile = (tool, big) => `<span class="vp-store-tile${big ? ' big' : ''}" style="background:${tool.color}">${escapeHTML(tool.name.trim().charAt(0).toUpperCase())}</span>`;

function renderStore(id) {
  screenLayer.className = 'vp-screen-layer full';
  screenLayer.scrollTop = 0;
  const tool = STORE_TOOLS.find((item) => item.id === id);
  if (id && tool) {
    screenLayer.innerHTML = `<div class="vp-screen-card vp-store-page">
      <div class="vp-screen-head">${backBtn('#/store')}<h2>${escapeHTML(tool.name)}</h2></div>
      <div class="vp-store-hero">${storeTile(tool, true)}<div><strong>${escapeHTML(tool.name)}</strong><small>${escapeHTML(tool.by)}</small></div></div>
      <a class="vp-primary vp-store-install" href="${tool.url}" target="_blank" rel="noopener noreferrer">${SI.dl_small} Install on Google Play</a>
      <div class="vp-plan-card"><strong>About</strong><small>${escapeHTML(tool.about)}</small></div>
      <div class="vp-plan-card"><strong>Good for</strong>${tool.good.map((g) => `<small>${escapeHTML(g)}</small>`).join('')}</div>
      <div class="vp-plan-card"><small>The install happens in Google Play. VidPrep AI only opens the app's Play Store page for you.</small></div>
    </div>`;
    return;
  }
  screenLayer.innerHTML = `<div class="vp-screen-card vp-store-page">
    <div class="vp-screen-head"><button class="vp-back" data-close="true" aria-label="Back">←</button><h2>AI Store</h2></div>
    <label class="vp-search-box vp-store-search">${SEARCH_ICON}<input id="vp-store-search" type="search" placeholder="Search AI tools" autocomplete="off"></label>
    <div class="vp-set-list" id="vp-store-list">${STORE_TOOLS.map((t) => `<button type="button" class="vp-set-row" data-store-name="${escapeHTML((t.name + ' ' + t.by + ' ' + t.tag).toLowerCase())}" data-target="#/store/${t.id}">${storeTile(t)}<span class="vp-set-t"><strong>${escapeHTML(t.name)}</strong><small>${escapeHTML(t.tag)}</small></span>${ICON.chevron}</button>`).join('')}</div>
    <div class="vp-plan-card hidden" id="vp-store-empty"><small>No AI tool found. Try another name.</small></div>
  </div>`;
}
screenLayer.addEventListener('input', (event) => {
  if (event.target.id !== 'vp-store-search') return;
  const q = event.target.value.trim().toLowerCase();
  let shown = 0;
  screenLayer.querySelectorAll('[data-store-name]').forEach((row) => {
    const match = !q || row.dataset.storeName.includes(q);
    row.style.display = match ? '' : 'none';
    if (match) shown += 1;
  });
  document.getElementById('vp-store-empty')?.classList.toggle('hidden', shown > 0);
});

function bindHashRoutes() {
  if (gateNeeded()) {
    renderAuthScreen(appState.authMode || 'signin', true);
    return;
  }
  const hash = location.hash || '';
  if (hash.startsWith('#/auth')) {
    renderAuthScreen();
  } else if (hash.startsWith('#/settings')) {
    renderSettings(hash.split('/')[2] || '');
  } else if (hash.startsWith('#/store')) {
    renderStore(hash.split('/')[2] || '');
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
            return `<div class="vp-list-row"><button class="vp-list-item" data-target="#/${isContent ? 'content' : 'quiz'}/${escapeHTML(item.id)}">${escapeHTML(item.title)}</button><button type="button" class="vp-chat-del" data-del-item="${escapeHTML(item.id)}" data-del-kind="${isContent ? 'content' : 'quiz'}" aria-label="Delete">${ICON.trash}</button></div>`;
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
        ${contentCardsHTML(saved)}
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
  const msgAct = target.closest('[data-msg-act]');
  if (msgAct) {
    const message = activeMessages()[Number(msgAct.dataset.i)];
    if (!message) return;
    if (msgAct.dataset.msgAct === 'copy') await copyText(message.content);
    else speakMessage(message.content, Number(msgAct.dataset.i));
    return;
  }
  const copySection = target.closest('[data-copy-section]');
  if (copySection) {
    const content = readStorage(`vp_content_${copySection.dataset.contentId}`, null);
    const section = content?.sections?.[Number(copySection.dataset.copySection)];
    if (section) await copyText(section.text, `${section.title} copied`);
    return;
  }
  if (target.closest('[data-copy-all]')) {
    const content = readStorage(`vp_content_${target.closest('[data-copy-all]').dataset.contentId}`, null);
    if (content) await copyText([content.title, '', ...content.sections.flatMap((section) => [section.title, section.text, ''])].join('\n').trim(), 'Everything copied');
    return;
  }
  const delChat = target.closest('[data-del-chat]');
  if (delChat) {
    await deleteChat(delChat.dataset.delChat);
    return;
  }
  const delItem = target.closest('[data-del-item]');
  if (delItem) {
    await deleteLibraryItem(delItem.dataset.delKind, delItem.dataset.delItem);
    return;
  }
  const chatButton = target.closest('[data-chat-id]');
  if (chatButton) {
    stopSpeaking();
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
  if (target.closest('.vp-back') && !target.closest('.vp-back').dataset.target) {
    clearInterval(focusTicker);
    screenLayer.className = 'vp-screen-layer hidden';
    screenLayer.innerHTML = '';
    location.hash = '';
  }
  if (target.closest('[data-target]')) {
    const route = target.closest('[data-target]').getAttribute('data-target');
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
  const filesOnly = flatMedia().length > 0;
  if (!value && !filesOnly) {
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
