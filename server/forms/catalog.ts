import { validateSafeUrl } from '../safety/policy.ts';
import type { SupportedPortalEntry } from './types.ts';

export const SUPPORTED_PORTALS: SupportedPortalEntry[] = [
  {
    id: 'student-bus-pass',
    name: 'Student Bus Pass Portal (Demo)',
    description: '2-step local Student Bus Pass application portal.',
    path: '/index.html',
    aliases: ['bus pass', 'student pass', 'transport pass', 'bus application', 'transit pass'],
  },
  {
    id: 'merit-scholarship',
    name: 'Student Merit Scholarship Portal (Demo)',
    description: '2-step scholarship portal with APAAR ID, domicile status, and IFSC verification.',
    path: '/scholarship.html',
    aliases: ['scholarship', 'merit grant', 'financial aid', 'tuition aid', 'stipend'],
  },
  {
    id: 'library-membership',
    name: 'City Public Library Membership Portal (Demo)',
    description: 'Single-page library card registration form with custom branch selector.',
    path: '/library.html',
    aliases: ['library', 'library card', 'library membership', 'book pass', 'reader card'],
  },
];

export interface ResolvedPortalTarget {
  portalId: string;
  portalName: string;
  url: string;
  matchedBy: 'explicit_url' | 'catalog';
}

export function identifySupportedPortal(
  instruction: string,
  localPortalBaseUrl = 'http://127.0.0.1:3000/sample-portal'
): ResolvedPortalTarget | null {
  const trimmed = instruction.trim();
  const explicitUrlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (explicitUrlMatch) {
    const check = validateSafeUrl(explicitUrlMatch[0]);
    if (check.valid && check.normalized) {
      return {
        portalId: 'custom-url',
        portalName: `Requested Portal (${check.domain})`,
        url: check.normalized,
        matchedBy: 'explicit_url',
      };
    }
  }

  const lower = trimmed.toLowerCase();
  const normalizedBase = localPortalBaseUrl.replace(/\/$/, '');

  for (const portal of SUPPORTED_PORTALS) {
    if (portal.aliases.some((alias) => lower.includes(alias))) {
      return {
        portalId: portal.id,
        portalName: portal.name,
        url: `${normalizedBase}${portal.path}`,
        matchedBy: 'catalog',
      };
    }
  }

  // Generic "apply for" / "fill form" with no recognized portal name returns null so caller can ask_user
  return null;
}
