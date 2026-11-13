import { configuredProviders } from '../lib/ai/providers.js';
import { imageConfigured } from '../lib/ai/image.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    name: 'VidPrep AI',
    status: 'ok',
    supabaseConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY),
    supabaseUrl: process.env.SUPABASE_URL || null,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || null,
    usageConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    dailyRequestLimit: 20,
    providersConfigured: configuredProviders(),
    imageConfigured: imageConfigured()
  });
}
