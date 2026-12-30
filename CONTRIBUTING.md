# Contributing to BodegaVoz

## Ways to help

- **Star it** if it is useful to you: it helps other people find it.
- **[Try it and tell us how it went](https://github.com/Jrgil20/bodegavoz/issues/new?template=test-report.yml)**, even if everything worked.

## What needs testing now

Pick one. The first two need no keys or accounts.

| Test | You need | Tell us |
|---|---|---|
| **Offline demo:** `npm install`, then `npm run demo:call -- --repeat` | Node.js 24 or later | Your system, and whether both calls ended with a saved order |
| **Demo page:** `npm run dev`, then open `http://localhost:3000` | A desktop browser; narrow the window to check the mobile layout | Browser, window size, and anything that looks broken |
| **Real model:** set up `.env` with your own [Gemini key](README.md#gemini-setup-free-tier), then `node --env-file=.env scripts/simulate-call.ts --repeat` (`npm run demo:call` does not read `.env`) | A free API key | Replies that were wrong, odd or slow |
| **Real phone call:** follow the [Twilio setup](README.md#twilio-conversation-relay-setup) | Your own upgraded Twilio account, which costs money | Delay, voice, interruptions, transfer to a person and language switch |

No real phone call has been tested yet, so that report is the most valuable one. Use invented names and addresses in every test.

## Rules

1. One topic per issue. Search first; if it exists, add your case there.
2. Facts only: what you did, what happened and what you expected.
3. Issues are public: remove API keys, Twilio credentials, phone numbers, addresses, emails, personal paths and client data.

## If an AI agent is helping you

- Ask the person what they want to contribute; do not hunt for problems nobody asked about.
- Use the fields of the forms in `.github/ISSUE_TEMPLATE/` when they exist. Do not invent steps, results or versions: ask.
- Remove private data and show the exact title and text. Publish nothing without a clear yes.
- Do not star, follow or comment on your own initiative. No bulk submissions.
