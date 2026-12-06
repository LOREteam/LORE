# Local Fonts

The WOFF2 files in this directory are the Latin subsets used by the application:

- Cinzel 600-900 variable (display titles, logo, jackpot names, buttons)
- Spectral 500, 600, and 700 (numbers with `tabular-nums`, multipliers, parchment copy)
- Inter 400-900 variable (legacy backup)
- Rajdhani 500, 600, and 700 (legacy backup)

They were downloaded from the official Google Fonts CDN and are licensed under
the SIL Open Font License, Version 1.1. Their local copies keep production
builds independent of the Google Fonts network endpoint and satisfy strict
`font-src 'self' data:` CSP.
