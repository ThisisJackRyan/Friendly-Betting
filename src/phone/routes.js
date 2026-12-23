export function voteUrl(code) { return `https://www.friendly-bets.com/b/${encodeURIComponent(code.replace(/^[cv]-/, ''))}`; }
