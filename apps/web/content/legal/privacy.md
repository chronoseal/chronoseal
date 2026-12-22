---
title: Privacy
description: What the Chronoseal services collect, why, and how long it is kept.
updated: 2026-12-22
---

<!-- COUNSEL-REVIEW-REQUIRED -->

## Public by design

Everything you do on Robinhood Chain — your address, subscriptions, payments, calls and scores — is public and permanent. We index it to show track records. We cannot delete it.

## What our servers process

- **Wallet address and the proof that you control it**, to open your session in the app and API. In the browser the
  wallet window is run by Privy, which receives your wallet address and the signed message to confirm the connection.
- **Delivery keys**, which are public keys you register onchain. Your delivery secret stays on your device.
- **Encrypted deliveries**, which the relay stores and passes on. We can't read them. They are removed after 90 days,
  when every call has long been public.
- **Request logs** (IP address, user agent, path, time), kept for a limited time for security and rate limiting. Hashed
  IP addresses in our security log are removed after 90 days, as are ended sessions.
- **Error reports**, if we turn error monitoring on: the error and the page or route where it happened. Cookies,
  headers, IP addresses, wallet sessions and request contents are removed before a report is sent.
- **A country code** from our hosting provider, to show the eligibility notice and restrict features where required. We don't store it.

## Cookies

We set three cookies, all strictly necessary: `cs_session` keeps you connected after your wallet connects, `cs_theme` remembers light or dark display, and `cs_notice` remembers that you've seen the eligibility notice. The wallet window keeps its own login state in your browser's storage. We don't use advertising or cross-site tracking cookies.

## Sharing

We use hosting and database providers, a wallet-connection provider (Privy), and may use an error-monitoring provider, who process data on our behalf. We don't sell personal data.

## Your rights

Depending on where you live, you may have rights to access, correct or delete personal data we hold off-chain, or to object to its use. Contact us through the [contact page](/contact). Onchain data can't be changed by anyone.

## Changes

We'll update this page when our practices change; the date above shows the latest version.
