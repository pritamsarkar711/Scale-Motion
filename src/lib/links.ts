/** Public destinations used by the web landing page and account desk. */
export const GITHUB_URL = 'https://github.com/pritamsarkar711/Scale-Motion';
export const RELEASES_URL = `${GITHUB_URL}/releases`;
export const DOWNLOAD_URL = RELEASES_URL;
export const WHATSAPP_NUMBER = '8801887799071';
export const WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent('Hi, I want to ask about Scalmo Studio.')}`;

export interface CommunityLink {
  id: 'telegram' | 'facebook' | 'whatsapp';
  name: string;
  href: string;
}

/** Add the real group URLs here when they are ready. */
export const COMMUNITY_LINKS: CommunityLink[] = [
  { id: 'telegram', name: 'Telegram', href: '' },
  { id: 'facebook', name: 'Facebook', href: '' },
  { id: 'whatsapp', name: 'WhatsApp', href: WHATSAPP_URL },
];
