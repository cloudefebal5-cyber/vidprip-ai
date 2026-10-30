export class SupabaseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SupabaseError';
  }
}

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new SupabaseError('Supabase is not configured.');
  }
  return { url: url.replace(/\/$/, ''), anonKey };
}

export async function supabaseRequest(path, accessToken, options = {}, apiKey = null) {
  const { url, anonKey } = getSupabaseConfig();
  let response;
  let text;
  try {
    response = await fetch(`${url}/rest/v1/${path}`, {
      ...options,
      headers: {
        apikey: apiKey || anonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...options.headers
      }
    });
    text = await response.text();
  } catch (error) {
    console.error('[supabase] Request failed', error);
    throw new SupabaseError('Unable to connect to Supabase.');
  }
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (error) {
      throw new SupabaseError('Supabase returned an unreadable response.');
    }
  }
  if (!response.ok) {
    const message = typeof data?.message === 'string' ? data.message : 'Supabase request failed.';
    throw new SupabaseError(message);
  }
  return data;
}

function getServiceRoleKey() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new SupabaseError('Supabase service role is not configured.');
  }
  return serviceRoleKey;
}

export async function consumeDailyUsage(userId) {
  const serviceRoleKey = getServiceRoleKey();
  const result = await supabaseRequest(
    'rpc/consume_ai_request',
    serviceRoleKey,
    { method: 'POST', body: JSON.stringify({ p_user_id: userId }) },
    serviceRoleKey
  );
  if (!result || typeof result.allowed !== 'boolean') {
    throw new SupabaseError('Supabase returned invalid usage information.');
  }
  return result;
}

export async function releaseDailyUsage(userId) {
  const serviceRoleKey = getServiceRoleKey();
  await supabaseRequest(
    'rpc/release_ai_request',
    serviceRoleKey,
    { method: 'POST', body: JSON.stringify({ p_user_id: userId }) },
    serviceRoleKey
  );
}

export async function getDailyUsage(accessToken) {
  const result = await supabaseRequest('rpc/get_ai_usage', accessToken, { method: 'POST', body: '{}' });
  if (!result || typeof result.used !== 'number' || typeof result.limit !== 'number') {
    throw new SupabaseError('Supabase returned invalid usage information.');
  }
  return result;
}

export async function saveChatExchange(accessToken, title, userMessage, assistantMessage) {
  const result = await supabaseRequest('rpc/save_chat_exchange', accessToken, {
    method: 'POST',
    body: JSON.stringify({
      p_chat_id: null,
      p_title: title,
      p_user_message: userMessage,
      p_assistant_message: assistantMessage
    })
  });
  if (typeof result !== 'string') throw new SupabaseError('Supabase did not return the saved chat ID.');
  return result;
}

export async function appendChatExchange(accessToken, chatId, title, userMessage, assistantMessage) {
  const result = await supabaseRequest('rpc/save_chat_exchange', accessToken, {
    method: 'POST',
    body: JSON.stringify({
      p_chat_id: chatId,
      p_title: title,
      p_user_message: userMessage,
      p_assistant_message: assistantMessage
    })
  });
  if (typeof result !== 'string' || result !== chatId) {
    throw new SupabaseError('Supabase did not return the saved chat ID.');
  }
  return result;
}

export async function getChatMessages(accessToken, chatId) {
  const rows = await supabaseRequest(
    `chats?id=eq.${encodeURIComponent(chatId)}&select=id,messages(role,content,created_at)&messages.order=created_at.asc&limit=1`,
    accessToken
  );
  if (!Array.isArray(rows) || !Array.isArray(rows[0]?.messages)) return null;
  return rows[0].messages
    .filter((message) => ['user', 'assistant'].includes(message.role) && typeof message.content === 'string')
    .map(({ role, content }) => ({ role, content }));
}

export async function saveGeneratedHistory(accessToken, userId, table, title, payload, kind) {
  const body = {
    user_id: userId,
    title,
    payload,
    ...(kind ? { kind } : {})
  };
  const rows = await supabaseRequest(`${table}?select=id`, accessToken, {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(body)
  });
  if (!Array.isArray(rows) || typeof rows[0]?.id !== 'string') {
    throw new SupabaseError('Supabase did not return the saved history ID.');
  }
  return rows[0].id;
}

export async function getUserHistory(accessToken) {
  const [chats, quizzes, contents, usage] = await Promise.all([
    supabaseRequest('chats?select=id,title,created_at,messages(id,role,content,created_at)&order=created_at.desc&limit=100', accessToken),
    supabaseRequest('quiz_history?select=id,title,payload,created_at&order=created_at.desc&limit=100', accessToken),
    supabaseRequest('content_history?select=id,title,kind,payload,created_at&order=created_at.desc&limit=100', accessToken),
    getDailyUsage(accessToken)
  ]);
  if (!Array.isArray(chats) || !Array.isArray(quizzes) || !Array.isArray(contents)) {
    throw new SupabaseError('Supabase returned invalid account history.');
  }
  return { chats, quizzes, contents, usage };
}
