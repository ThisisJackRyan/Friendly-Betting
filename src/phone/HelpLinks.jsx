import { isNativeApp } from '../platform/runtime';
import { proPrivacyUrl, proTermsUrl, supportUrl } from './proConfig';

export const HELP_LINKS_COPY = {
  label: 'Help and legal',
  help: 'Help',
  privacy: 'Privacy',
  terms: 'Terms',
};

// Help, Privacy and Terms at the foot of the home page, for everyone, signed
// in or not. The site links its own pages; the app opens the live pages
// outside the app (Safari on iOS), as the Account sheet does.
export default function HelpLinks() {
  const native = isNativeApp();
  const links = [
    [HELP_LINKS_COPY.help, native ? supportUrl() : '/support'],
    [HELP_LINKS_COPY.privacy, native ? proPrivacyUrl() : '/privacy'],
    [HELP_LINKS_COPY.terms, native ? proTermsUrl() : '/terms'],
  ];
  return (
    <nav className="help-links" aria-label={HELP_LINKS_COPY.label}>
      {links.map(([label, href]) => (
        <a
          key={label}
          className="help-link"
          href={href}
          {...(native ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
