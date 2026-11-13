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
  const userLeft = document.getElementById('vp-user-left');
  const userAvatar = document.getElementById('vp-avatar');
  const usageDisplay = document.querySelector('.vp-usage-mini strong');
  if (!userName || !userEmail) return;

  const dailyLimit = appState.usage?.limit || appState.apiConfig?.dailyRequestLimit || 20;
  const requestsLeft = appState.usage ? Math.max(0, appState.usage.limit - appState.usage.used) : dailyLimit;
  if (userLeft) userLeft.textContent = String(requestsLeft);
  userEmail.textContent = 'Free Plan';
  if (appState.auth?.user) {
    const label = appState.auth.user.email || 'Signed in';
    userName.textContent = label;
    if (userAvatar) userAvatar.textContent = label.charAt(0).toUpperCase();
  } else {
    userName.textContent = 'Log In';
    if (userAvatar) userAvatar.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M5 20c.8-3.6 3.6-5.4 7-5.4s6.2 1.8 7 5.4"/></svg>';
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
  if ((payload.image || payload.attachments?.length) && !config.providersConfigured?.some((name) => ['gemini', 'groq'].includes(name))) {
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
      key === 'vp_media' ||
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
    <div class="vp-dr-top">
      <div class="vp-dr-searchrow">
        <label class="vp-dr-search">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input id="vpSearch" type="search" placeholder="Search" autocomplete="off" />
        </label>
        <button class="vp-close" aria-label="Close"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      </div>
      <button class="vp-dr-item" id="vp-new-chat" type="button">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4H8a4 4 0 0 0-4 4v8a4 4 0 0 0 4 4h8a4 4 0 0 0 4-4v-4"/><path d="M19.4 3.6a1.9 1.9 0 0 1 0 2.7L12 13.7 8.6 14.4l.7-3.4 7.4-7.4a1.9 1.9 0 0 1 2.7 0Z"/></svg>
        <span>New Chat</span>
      </button>
      <button class="vp-dr-item" type="button" data-target="#/store">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="2.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2.2"/></svg>
        <span>AI Store</span>
      </button>
      <button class="vp-dr-item" type="button" data-target="#/library/saved">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>
        <span>Library</span>
      </button>
    </div>
    <div class="vp-dr-scroll">
      <div class="vp-pro">
        <svg class="vp-pro-logo" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4Z"/><path d="M12 2.8v9.4m0 0 8-4.8m-8 4.8-8-4.8m8 4.8v9"/></svg>
        <div class="vp-pro-text"><strong>Get PRO Access</strong><small>Upgrade for higher limits</small></div>
        <button class="vp-pro-btn" type="button" data-target="#/settings/usage">Upgrade now</button>
      </div>
      <div class="vp-dr-sec"><h3>Media</h3><button type="button" class="vp-more-link" data-target="#/library/saved">More <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button></div>
      <div class="vp-media-row" id="vp-media-row"></div>
      <div class="vp-dr-sec"><h3>Chat History</h3></div>
      <div class="vp-chat-groups"></div>
      <button class="vp-install${deferredInstall ? '' : ' hidden'}" data-install id="vp-install" type="button"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M8 11l4 4 4-4"/><path d="M5 20h14"/></svg> Install app</button>
    </div>
    <div class="vp-user-card">
      <button class="vp-user-main" id="vp-auth-action" type="button">
        <span class="vp-avatar" id="vp-avatar"></span>
        <span class="vp-user-details"><strong id="vp-user-name">Log In</strong><small><span id="vp-user-email">Free Plan</span><span class="vp-credit"><i></i><b id="vp-user-left">20</b></span></small></span>
      </button>
      <button class="vp-gear" data-target="#/settings" aria-label="Settings"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg></button>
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
  // Signed in: open Settings (Sign out lives there). Signed out: open Log In.
  location.hash = appState.auth ? '#/settings' : '#/auth';
  bindHashRoutes();
  drawer.classList.add('hidden');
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
  chatList.innerHTML = messages.map((message, index) => message.role === 'assistant' && message.mediaId
    ? imageMessageHTML(message)
    : message.role === 'assistant'
    ? `<div class="vp-message vp-message-assistant"><div class="vp-col"><div class="vp-bubble assistant vp-md">${window.renderMarkdown(appState.reveal && index === lastIndex && !pending ? revealText(appState.reveal) : message.content)}</div>${actions(index, 'assistant')}</div></div>`
    : `<div class="vp-message vp-message-user"><div class="vp-col"><div class="vp-bubble user">${escapeHTML(message.content)}</div>${actions(index, 'user')}</div></div>`
  ).join('') + (pending
    ? (pending.image ? imageWaitHTML() : '<div class="vp-message vp-message-assistant"><div class="vp-thinking" role="status" aria-label="VidPrep AI is thinking"><img src="assets/vidprep-ai-mark.png" alt=""></div></div>')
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

function chatDateLabel(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return 'Today';
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function updateDrawerMedia() {
  const row = drawer.querySelector('#vp-media-row');
  if (!row) return;
  const pictures = readMedia().slice(0, 6).map((item) => `
    <button type="button" class="vp-media-tile img" data-media-id="${escapeHTML(item.id)}" aria-label="Open image"><img src="${item.image}" alt=""></button>`);
  const quizzes = readStorage('vp_quizzes', []).map((item) => ({ ...item, isContent: false }));
  const contents = readStorage('vp_contents', []).map((item) => ({ ...item, isContent: true }));
  const others = [...contents, ...quizzes].slice(0, 6).map((item) => `
    <button type="button" class="vp-media-tile" data-target="#/${item.isContent ? 'content' : 'quiz'}/${escapeHTML(item.id)}">
      <img src="assets/vidprep-ai-mark.png" alt="">
      <small>${escapeHTML(clampText(item.title || (item.isContent ? 'Content' : 'Quiz')))}</small>
    </button>`);
  const tiles = [...pictures, ...others].slice(0, 8);
  row.innerHTML = tiles.length ? tiles.join('') : '<span class="vp-media-tile empty" aria-hidden="true"></span>';
}

function updateDrawer(query = '') {
  const groupsEl = drawer.querySelector('.vp-chat-groups');
  const normalizedQuery = query.trim().toLowerCase();
  updateDrawerMedia();
  const chats = appState.chats.filter((chat) => !normalizedQuery || (chat.message || '').toLowerCase().includes(normalizedQuery));
  if (!chats.length) {
    groupsEl.innerHTML = '<div class="vp-empty-state">No chats</div>';
    return;
  }
  groupsEl.innerHTML = chats.map((chat) => `
    <div class="vp-chat-row ${chat.id === appState.activeChatId ? 'active' : ''}">
      <button class="vp-chat-item ${chat.id === appState.activeChatId ? 'active' : ''}" data-chat-id="${escapeHTML(chat.id)}">
        <span class="vp-ci-ic"><img src="assets/vidprep-ai-mark.png" alt=""></span>
        <span class="vp-ci-tx"><b>${escapeHTML(clampText(chat.message || 'Untitled chat'))}</b><small>${escapeHTML(chatDateLabel(chat.createdAt))}</small></span>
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

// =====================  Image mode (Chat / Image selector)  =====================
// Pictures come from /api/image (its own IMAGE_API_KEY keys). They are kept on this device in "vp_media"
// (shown in the sidebar Media row) so they survive the chat list being reloaded from the account.
function kindIcon(kind) {
  return kind === 'image'
    ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 17.5 4.7-4.6 3.4 3.2 2.3-2.2 4.6 4.1"/></svg>'
    : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a7.5 7.5 0 0 1-10.9 6.7L4 20l1.4-4.4A7.5 7.5 0 1 1 20 12Z"/></svg>';
}

function syncKindUI() {
  const wrap = document.getElementById('vp-kind-wrap');
  if (!wrap) return;
  const image = appState.kind === 'image';
  wrap.hidden = Boolean(appState.mode); // Quiz / Shorts / Long video have their own mode chip
  wrap.querySelector('.lb').textContent = image ? 'Image' : 'Chat';
  wrap.querySelector('.ic').innerHTML = kindIcon(image ? 'image' : 'chat');
  wrap.querySelectorAll('[data-kind]').forEach((item) => item.classList.toggle('on', item.dataset.kind === (image ? 'image' : 'chat')));
  if (!appState.mode) textarea.placeholder = image ? 'Describe the image you want…' : 'Paste a link, topic or notes…';
}

function mediaCacheStore() {
  return window.__vpMediaCache || (window.__vpMediaCache = {});
}

function readMedia() {
  const list = readStorage('vp_media', []);
  return Array.isArray(list) ? list : [];
}

function findMedia(id) {
  return mediaCacheStore()[id] || readMedia().find((item) => item.id === id) || null;
}

function saveMedia(item) {
  mediaCacheStore()[item.id] = item;
  let list = [item, ...readMedia().filter((entry) => entry.id !== item.id)].slice(0, 10);
  while (list.length) {
    try {
      localStorage.setItem('vp_media', JSON.stringify(list));
      return;
    } catch (error) {
      list = list.slice(0, -1); // storage full: drop the oldest picture and retry
    }
  }
}

function deleteMedia(id) {
  delete mediaCacheStore()[id];
  try {
    localStorage.setItem('vp_media', JSON.stringify(readMedia().filter((item) => item.id !== id)));
  } catch (error) { /* ignore */ }
}

function shrinkImage(src, max = 896, quality = 0.85) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch (error) {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}

function imageMessageHTML(message) {
  const media = findMedia(message.mediaId);
  const body = media
    ? `<button type="button" class="vp-imgbtn" data-media-id="${escapeHTML(media.id)}" aria-label="Open image"><img src="${media.image}" alt="${escapeHTML(media.prompt || 'Generated image')}"></button>`
    : '<div class="vp-img-gone">This image is no longer saved on this device.</div>';
  return `<div class="vp-message vp-message-assistant"><div class="vp-col"><div class="vp-bubble assistant vp-imgmsg">${body}</div></div></div>`;
}

function imageWaitHTML() {
  return '<div class="vp-message vp-message-assistant"><div class="vp-bubble assistant vp-imgmsg"><div class="vp-imgwait" role="status"><img src="assets/vidprep-ai-mark.png" alt=""><span>Creating your image…</span></div></div></div>';
}

function openImageViewer(id) {
  const media = findMedia(id);
  if (!media) return;
  document.querySelector('.vp-imgview')?.remove();
  const view = document.createElement('div');
  view.className = 'vp-imgview';
  view.innerHTML = `<div class="vp-imgview-card">
      <div class="vp-imgview-head"><strong>Image</strong><button type="button" data-iv="close" aria-label="Close"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <img src="${media.image}" alt="${escapeHTML(media.prompt || 'Generated image')}">
      <p class="vp-imgview-prompt">${escapeHTML(media.prompt || '')}</p>
      <div class="vp-imgview-actions">
        <a class="vp-pill dark" href="${media.image}" download="vidprep-ai-${escapeHTML(media.id)}.jpg">Download</a>
        <button type="button" class="vp-pill" data-iv="delete">Delete</button>
      </div>
    </div>`;
  view.addEventListener('click', (event) => {
    const action = event.target.closest('[data-iv]')?.dataset.iv;
    if (action === 'delete') {
      deleteMedia(id);
      view.remove();
      updateDrawerMedia();
      if (chatList.querySelector(`[data-media-id="${id}"]`)) renderChatHistory();
      window.VP.say('Image deleted');
    } else if (action === 'close' || event.target === view) {
      view.remove();
    }
  });
  document.body.appendChild(view);
}

function chatImage(prompt, mediaId, existingChat = null) {
  const messages = [
    ...(existingChat?.messages || []),
    { role: 'user', content: prompt },
    { role: 'assistant', content: `Generated image: ${prompt}`, mediaId }
  ];
  const chat = {
    ...existingChat,
    id: existingChat?.id || makeId('chat'),
    serverId: existingChat?.serverId || null,
    message: messages.find((item) => item.role === 'user')?.content || prompt,
    reply: messages[messages.length - 1].content,
    messages,
    provider: existingChat?.provider || null,
    createdAt: existingChat?.createdAt || new Date().toISOString(),
    mode: 'chat'
  };
  appState.chats = appState.chats.filter((item) => item.id !== chat.id);
  appState.chats.unshift(chat);
  appState.activeChatId = chat.id;
  persistState();
  stopReveal();
  renderChatHistory();
  updateDrawer();
}

async function sendImagePrompt(prompt) {
  if (!prompt) {
    window.VP.say('Describe the image you want first.');
    textarea.focus();
    return false;
  }
  const config = await publicConfigPromise;
  if (config && config.imageConfigured === false) {
    window.VP.say('Image generation is not set up yet. Add IMAGE_API_KEY on the server.');
    return false;
  }
  const existingChat = appState.chats.find((item) => item.id === appState.activeChatId) || null;
  appState.pending = { message: prompt, image: true };
  renderChatHistory();
  let result;
  try {
    result = await requestAI('/api/image', { prompt });
  } finally {
    appState.pending = null;
  }
  if (result.demo) {
    renderChatHistory();
    window.VP.say(result.reason);
    return false;
  }
  const original = `data:${result.data.mimeType || 'image/png'};base64,${result.data.image}`;
  const image = await shrinkImage(original);
  const id = makeId('media');
  saveMedia({ id, prompt, image, createdAt: new Date().toISOString() });
  chatImage(prompt, id, existingChat);
  notifyDone('Your image is ready', prompt.slice(0, 90));
  return true;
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
  syncKindUI();
}

function setMode(mode) {
  if ((mode === 'short' || mode === 'long' || mode === 'quiz') && appState.attachments.some((item) => item.kind === 'video')) {
    appState.attachments = appState.attachments.filter((item) => item.kind !== 'video');
    renderAttachmentBar();
    window.VP.say('Video frames work in Chat. Photos and PDFs stay attached.');
  }
  appState.mode = mode;
  if (mode) appState.kind = 'chat';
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

      if (appState.kind === 'image') return await sendImagePrompt(cleaned);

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
const STORE_CSS = `/* ---------- AI Store ---------- */
.vp-store-page .vp-screen-head { display: flex; align-items: center; gap: 10px; padding-bottom: 4px; }
.vp-store-search { display: flex; align-items: center; gap: 8px; background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 0 14px; color: var(--mute); }
.vp-store-search input { flex: 1; min-width: 0; border: 0 !important; background: transparent !important; outline: none; padding: 13px 0; font: inherit; color: var(--ink); }
.vp-store-tile { width: 44px; height: 44px; border-radius: 22%; flex: 0 0 auto; display: inline-block; overflow: hidden; background: #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.06); }
.vp-store-tile img { width: 100%; height: 100%; display: block; object-fit: cover; }
.vp-store-tile.big { width: 72px; height: 72px; }
.vp-store-hero { display: flex; align-items: center; gap: 14px; padding: 4px 2px; }
.vp-store-hero strong { display: block; font-size: 22px; font-weight: 800; }
.vp-store-hero small { color: var(--mute); font-weight: 600; }
.vp-store-install { display: flex; align-items: center; justify-content: center; gap: 8px; text-align: center; text-decoration: none; }
.vp-store-page .hidden { display: none; }
`;
(() => { const st = document.createElement('style'); st.id = 'vp-store-css'; st.textContent = STORE_CSS; document.head.appendChild(st); })();
const STORE_LOGOS = {"claude": "data:image/jpeg;base64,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", "gemini": "data:image/jpeg;base64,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", "chatgpt": "data:image/jpeg;base64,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", "perplexity": "data:image/jpeg;base64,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", "deepseek": "data:image/jpeg;base64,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", "vn": "data:image/jpeg;base64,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", "grok": "data:image/jpeg;base64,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", "copilot": "data:image/jpeg;base64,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", "ai-studio": "data:image/jpeg;base64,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", "nova": "data:image/jpeg;base64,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", "lovable": "data:image/jpeg;base64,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", "canva": "data:image/jpeg;base64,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", "assistant": "data:image/jpeg;base64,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", "flow": "data:image/jpeg;base64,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", "replit": "data:image/jpeg;base64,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"};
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
const storeTile = (tool, big) => { const z = big ? 72 : 44; return `<span class="vp-store-tile${big ? ' big' : ''}" style="width:${z}px;height:${z}px;border-radius:22%;overflow:hidden;display:inline-block;flex:0 0 auto;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.06)"><img src="${STORE_LOGOS[tool.id]}" alt="${escapeHTML(tool.name)}" style="width:100%;height:100%;display:block;object-fit:cover"></span>`; };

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


// =====================  Voice assistant (full-screen, ChatGPT-style)  =====================
(() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const waveButton = document.getElementById('vp-wave');
  if (!waveButton) return;
  const isAndroid = /Android/i.test(navigator.userAgent);
  const MIC = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/></svg>';
  const MIC_OFF = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 9.3V6a3 3 0 0 0-5.9-.8M9 9v3a3 3 0 0 0 4.6 2.5"/><path d="M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 11.1 5.7M12 18v3M3 3l18 18"/></svg>';
  let overlay = null;
  let S = null;

  const caption = (text) => { if (overlay) overlay.querySelector('.vp-voice-cap').textContent = text || ''; };
  const setState = (state) => {
    if (!S || !overlay) return;
    S.state = state;
    overlay.className = `vp-voice st-${state}`;
    const texts = { listening: 'Listening…', thinking: 'Thinking…', speaking: '', idle: 'Tap the circle to talk', muted: 'Microphone is muted' };
    if (state !== 'listening' || !S.heard) caption(texts[state] || '');
  };

  function startAnalyser() {
    if (isAndroid || !navigator.mediaDevices?.getUserMedia) return; // on Android the recognizer needs the mic for itself
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then((stream) => {
      if (!S || !S.alive) { stream.getTracks().forEach((track) => track.stop()); return; }
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      S.audio = { stream, ctx, analyser, data: new Uint8Array(analyser.fftSize) };
    }).catch(() => { /* orb falls back to the simulated movement */ });
  }

  function micLevel() {
    const a = S.audio;
    if (!a) return null;
    a.analyser.getByteTimeDomainData(a.data);
    let sum = 0;
    for (let i = 0; i < a.data.length; i += 1) { const v = (a.data[i] - 128) / 128; sum += v * v; }
    return Math.sqrt(sum / a.data.length);
  }

  function animate() {
    if (!S || !S.alive) return;
    const t = performance.now() / 1000;
    let target = 0.04;
    if (S.state === 'listening') {
      const level = micLevel();
      target = level !== null ? Math.min(1, level * 8) : Math.min(1, S.bump * 1.0 + 0.09 * (Math.sin(t * 2.3) + 1));
    } else if (S.state === 'speaking') {
      target = 0.3 + 0.3 * (Math.sin(t * 7.3) * 0.5 + 0.5) * (Math.sin(t * 2.1 + 1) * 0.5 + 0.5) + S.bump * 0.4;
    } else if (S.state === 'thinking') {
      target = 0.1 + 0.08 * Math.sin(t * 2.2);
    }
    S.bump *= 0.93;
    S.lvl += (target - S.lvl) * 0.28;
    overlay.style.setProperty('--lvl', Math.max(0, S.lvl).toFixed(3));
    S.raf = requestAnimationFrame(animate);
  }

  function stopRecognition() {
    const rec = S?.rec;
    if (!rec) return;
    S.rec = null;
    try { rec.abort(); } catch (error) { /* ignore */ }
  }

  function listen() {
    if (!S || !S.alive || S.busy) return;
    if (S.muted) { setState('muted'); return; }
    if (S.rec) return;
    S.heard = false;
    setState('listening');
    const rec = new SR();
    S.rec = rec;
    rec.lang = speechLang('');
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    let finalText = '';
    let interim = '';
    rec.onspeechstart = () => { S.bump = 1; };
    rec.onresult = (event) => {
      interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += piece; else interim += piece;
      }
      S.bump = 1;
      S.heard = true;
      caption((finalText + ' ' + interim).trim());
    };
    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        window.VP.say('Allow microphone access to use the voice assistant.');
        close();
      } else if (event.error === 'network') {
        S.netError = true;
      }
    };
    rec.onend = () => {
      if (!S || S.rec !== rec) return;
      S.rec = null;
      if (!S.alive || S.busy || S.muted) return;
      const text = (finalText || interim).trim();
      if (text) { S.silent = 0; void handleTurn(text); return; }
      if (S.netError) { S.netError = false; caption('No internet connection'); setState('idle'); caption('Voice needs internet. Tap the circle to retry'); return; }
      S.silent += 1;
      if (S.silent >= 4) { S.silent = 0; setState('idle'); return; }
      setTimeout(listen, 200);
    };
    try { rec.start(); } catch (error) { S.rec = null; setTimeout(listen, 400); }
  }

  function speak(text) {
    return new Promise((resolve) => {
      const clean = plainForSpeech(text);
      if (!clean || !('speechSynthesis' in window)) { resolve(); return; }
      try { window.speechSynthesis.cancel(); } catch (error) { /* ignore */ }
      const pieces = clean.match(/[^.!?।\n]+[.!?।]?/g) || [clean];
      const chunks = [];
      let current = '';
      for (const piece of pieces) {
        if ((current + piece).length > 170 && current) { chunks.push(current); current = piece; } else current += piece;
      }
      if (current.trim()) chunks.push(current);
      setState('speaking');
      S.stopSpeech = () => { S.stopSpeech = null; try { window.speechSynthesis.cancel(); } catch (error) { /* ignore */ } resolve(); };
      chunks.forEach((chunk, position) => {
        const utterance = new SpeechSynthesisUtterance(chunk.trim());
        utterance.lang = speechLang(chunk);
        utterance.rate = Number(appState.settings.voiceRate) || 1;
        utterance.onboundary = () => { if (S) S.bump = 1; };
        if (position === chunks.length - 1) {
          utterance.onend = utterance.onerror = () => { if (S) S.stopSpeech = null; resolve(); };
        }
        window.speechSynthesis.speak(utterance);
      });
    });
  }

  async function handleTurn(text, { typed = false } = {}) {
    if (!S || S.busy) return;
    S.busy = true;
    stopRecognition();
    setState('thinking');
    caption(text);
    const media = flatMedia();
    let reply = null;
    try {
      const result = await requestAI('/api/chat', {
        prompt: text,
        voice: true,
        history: S.history.slice(-10),
        attachments: media.length ? media : undefined
      });
      if (result.demo) {
        window.VP.say(result.reason);
        caption(result.reason);
        if (S) { S.busy = false; setState('idle'); caption(result.reason); }
        return;
      }
      reply = result.data.reply;
      // Voice talk is private: kept only in memory for follow-up questions, never added to chat history.
      S.history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
      if (media.length) clearImageAttachment();
    } catch (error) {
      console.error('Voice request failed', error);
      const message = error.message || 'Could not get an answer. Try again.';
      window.VP.say(message);
      if (S) { S.busy = false; setState('idle'); caption(message); }
      return;
    }
    if (!S || !S.alive) return; // closed while thinking
    await speak(reply);
    if (!S) return;
    S.busy = false;
    if (S.alive) { setState('idle'); listen(); }
  }

  function close() {
    if (!S) return;
    S.alive = false;
    cancelAnimationFrame(S.raf);
    stopRecognition();
    try { window.speechSynthesis?.cancel(); } catch (error) { /* ignore */ }
    if (S.audio) {
      S.audio.stream.getTracks().forEach((track) => track.stop());
      try { S.audio.ctx.close(); } catch (error) { /* ignore */ }
    }
    try { S.wake?.release?.(); } catch (error) { /* ignore */ }
    overlay.remove();
    document.body.classList.remove('vp-voice-open');
    overlay = null;
    S = null;
  }

  function settingsMenu(anchor) {
    const old = overlay.querySelector('.vp-voice-menu');
    if (old) { old.remove(); return; }
    const current = appState.settings.voiceLang || 'auto';
    const rate = String(Number(appState.settings.voiceRate) || 1);
    const langs = [['auto', 'Auto'], ['hi-IN', 'हिन्दी'], ['en-IN', 'English']];
    const rates = [['0.9', 'Slow'], ['1', 'Normal'], ['1.2', 'Fast']];
    const menu = document.createElement('div');
    menu.className = 'vp-voice-menu';
    menu.innerHTML = `<div class="t">Speaking language</div><div class="r">${langs.map(([v, l]) => `<button type="button" data-lang="${v}" class="${v === current ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="t">Voice speed</div><div class="r">${rates.map(([v, l]) => `<button type="button" data-rate="${v}" class="${v === rate ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    menu.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.lang) appState.settings.voiceLang = button.dataset.lang;
      if (button.dataset.rate) appState.settings.voiceRate = Number(button.dataset.rate);
      persistState();
      menu.remove();
      if (S && S.state === 'listening') { stopRecognition(); setTimeout(listen, 150); }
    });
    overlay.appendChild(menu);
  }

  function open() {
    if (overlay) return;
    if (!SR) { window.VP.say('Voice assistant needs Chrome (speech recognition is not supported here).'); return; }
    stopSpeaking();
    overlay = document.createElement('div');
    overlay.className = 'vp-voice st-idle';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Voice assistant');
    overlay.innerHTML = `
      <div class="vp-voice-top">
        <button type="button" class="vp-vbtn" data-v="menu" aria-label="Chats"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 8h14M5 16h9"/></svg></button>
        <button type="button" class="vp-vbtn" data-v="settings" aria-label="Voice settings"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/></svg></button>
      </div>
      <button type="button" class="vp-orb-wrap" data-v="orb" aria-label="Talk"><span class="vp-orb"><i class="fx a"></i><i class="fx b"></i></span></button>
      <div class="vp-voice-cap" aria-live="polite"></div>
      <div class="vp-voice-bar">
        <form class="vp-voice-input" data-v="form"><button type="button" data-v="plus" aria-label="Attach"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button><input type="text" placeholder="Ask VidPrep AI" enterkeyhint="send" autocomplete="off"></form>
        <button type="button" class="vp-vbtn big" data-v="mute" aria-label="Mute microphone">${MIC}</button>
        <button type="button" class="vp-vbtn big white" data-v="close" aria-label="End voice mode"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      </div>`;
    document.body.appendChild(overlay);
    document.body.classList.add('vp-voice-open');
    S = { history: [], alive: true, busy: false, muted: false, state: 'idle', lvl: 0, bump: 0, rec: null, silent: 0, heard: false, audio: null, raf: 0 };
    try { navigator.wakeLock?.request('screen').then((lock) => { if (S) S.wake = lock; else lock.release(); }).catch(() => {}); } catch (error) { /* ignore */ }

    overlay.addEventListener('click', (event) => {
      const target = event.target.closest('[data-v]');
      if (!target || !S) return;
      const action = target.dataset.v;
      if (action === 'close') close();
      else if (action === 'menu') { close(); drawer.classList.remove('hidden'); }
      else if (action === 'settings') settingsMenu(target);
      else if (action === 'plus') fileInput.click();
      else if (action === 'mute') {
        S.muted = !S.muted;
        target.innerHTML = S.muted ? MIC_OFF : MIC;
        target.classList.toggle('muted', S.muted);
        target.setAttribute('aria-label', S.muted ? 'Unmute microphone' : 'Mute microphone');
        if (S.muted) { stopRecognition(); if (S.state === 'listening') setState('muted'); }
        else if (!S.busy && S.state !== 'speaking') listen();
        else if (S.state === 'speaking') { /* resumes listening after the answer */ }
      } else if (action === 'orb') {
        if (S.state === 'speaking' && S.stopSpeech) S.stopSpeech();   // interrupt the answer, then it listens again
        else if (S.state === 'idle' || S.state === 'muted') { S.muted = false; overlay.querySelector('[data-v="mute"]').innerHTML = MIC; overlay.querySelector('[data-v="mute"]').classList.remove('muted'); listen(); }
      }
    });
    overlay.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      const input = event.target.querySelector('input');
      const value = input.value.trim();
      if (!value || S.busy) return;
      input.value = '';
      if (S.stopSpeech) S.stopSpeech();
      void handleTurn(value, { typed: true });
    });
    startAnalyser();
    S.raf = requestAnimationFrame(animate);
    listen();
  }

  waveButton.addEventListener('click', open);
})();

// ---- Chat / Image selector wiring ----
(() => {
  const wrap = document.getElementById('vp-kind-wrap');
  if (!wrap) return;
  const button = wrap.querySelector('#vp-kind');
  const menu = wrap.querySelector('.vp-kind-menu');
  appState.kind = appState.kind || 'chat';
  const closeMenu = () => { menu.classList.remove('open'); button.setAttribute('aria-expanded', 'false'); };
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    button.setAttribute('aria-expanded', String(menu.classList.toggle('open')));
  });
  menu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-kind]');
    if (!item) return;
    appState.kind = item.dataset.kind === 'image' ? 'image' : 'chat';
    closeMenu();
    syncKindUI();
    textarea.focus();
  });
  document.addEventListener('click', (event) => { if (!wrap.contains(event.target)) closeMenu(); });
  // Open a picture from the chat or from the sidebar Media row.
  chatList.addEventListener('click', (event) => {
    const target = event.target.closest('[data-media-id]');
    if (target) openImageViewer(target.dataset.mediaId);
  });
  drawer.addEventListener('click', (event) => {
    const target = event.target.closest('[data-media-id]');
    if (!target) return;
    drawer.classList.add('hidden');
    openImageViewer(target.dataset.mediaId);
  });
  syncKindUI();
})();
