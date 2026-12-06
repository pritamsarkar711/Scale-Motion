/** Public destinations used by the web landing page and account desk. */
export const DOWNLOAD_URL = '/download/latest';
/**
 * The portable build has its own redirect. Naming it here keeps both download
 * buttons working even when the release manifest cannot be read.
 */
export const PORTABLE_URL = '/download/portable';
export const WHATSAPP_NUMBER = '8801887799071';
export const WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent('Hi, I want to ask about Scalmo.')}`;
export const TELEGRAM_USERNAME = '@joegoldberg2025';
export const TELEGRAM_URL = 'https://t.me/joegoldberg2025';

export interface CommunityLink {
  id: 'telegram' | 'whatsapp';
  name: string;
  href: string;
}

export const COMMUNITY_LINKS: CommunityLink[] = [
  { id: 'telegram', name: 'Telegram', href: TELEGRAM_URL },
  { id: 'whatsapp', name: 'WhatsApp', href: WHATSAPP_URL },
];
