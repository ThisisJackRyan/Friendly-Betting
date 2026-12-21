import { isNativeApp } from '../platform/runtime';
import { proPrivacyUrl, proTermsUrl, supportUrl } from './proConfig';
import { showPrivacyOptions, usePrivacyOptionsRequired } from '../ads/privacyOptions';

export const HELP_LINKS_COPY = {
  label: 'Help and legal',
  help: 'Help',
  privacy: 'Privacy',
  terms: 'Terms',
  // Google's privacy options form, when UMP says the app must offer it.
  privacyChoices: 'Privacy choices',
};

// Help, Privacy and Terms at the foot of the home page, for everyone, signed
// in or not. The site links its own pages; the app opens the live pages
// outside the app (Safari on iOS), as the Account sheet does. In the app,
// Privacy choices follows while Google's consent tool asks for it.
export default function HelpLinks() {
  const native = isNativeApp();
  const choices = usePrivacyOptionsRequired();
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
      {native && choices && (
        <button type="button" className="help-link help-link-button" onClick={showPrivacyOptions}>
          {HELP_LINKS_COPY.privacyChoices}
        </button>
      )}
    </nav>
  );
}
