/** Public destinations used by the web landing page and account desk. */
export const GITHUB_URL = 'https://github.com/pritamsarkar711/Scale-Motion';
export const RELEASES_URL = `${GITHUB_URL}/releases`;
export const DOWNLOAD_URL = RELEASES_URL;
export const WHATSAPP_NUMBER = '880187799071';
export const WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent('Hi, I want to ask about Scalmo.')}`;
export const TELEGRAM_USERNAME = '@jo_goldberg_2025';
export const TELEGRAM_URL = 'https://t.me/jo_goldberg_2025';

export interface CommunityLink {
  id: 'telegram' | 'whatsapp';
  name: string;
  href: string;
}

export const COMMUNITY_LINKS: CommunityLink[] = [
  { id: 'telegram', name: 'Telegram', href: TELEGRAM_URL },
  { id: 'whatsapp', name: 'WhatsApp', href: WHATSAPP_URL },
];
