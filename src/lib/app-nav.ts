/**
 * The hasit.in app switcher, defined once.
 *
 * Two documents render this list: the portfolio (`hasit.in`) and the TRX faucet
 * (`trx.hasit.in`). Each had its own copy, and they had already drifted — one
 * called the app "Hasit Fitness", the other "Fitness"; one labelled the menu
 * "Built by Hasit", the other "Apps". Adding an app meant remembering both.
 *
 * The list is data, not markup, so tests can assert that every entry points at
 * a host the Worker actually serves (`resolveAppKey` knows the set) and that
 * both navs render the same set of links in the same order.
 */

import { escapeHtml } from './html.ts';
import { TRX_PUBLIC_ORIGIN } from './trx-host.ts';

/** One entry in the app switcher. */
export interface AppNavItem {
  /** Visible label. Keep it short: the dropdown is 180px wide. */
  label: string;
  /** Absolute URL. */
  href: string;
  /** Decorative emoji, hidden from assistive tech by the renderer. */
  icon: string;
}

/**
 * The apps in display order, most-used first.
 *
 * `trxHref` lets the faucet link to itself on whatever host served the request
 * (`trx2` redirects, but referral links should still resolve) without
 * duplicating this list.
 */
export function appNavItems(trxHref: string = TRX_PUBLIC_ORIGIN): AppNavItem[] {
  return [
    { label: 'Hasit AI', href: 'https://ai.hasit.in', icon: '🤖' },
    { label: 'Fitness', href: 'https://fitness.hasit.in', icon: '💪' },
    { label: 'Quizify', href: 'https://quizify.hasit.in', icon: '⚡' },
    { label: 'Validate LLM', href: 'https://validate-llm.hasit.in', icon: '✅' },
    { label: 'Interview', href: 'https://interview.hasit.in', icon: '🎯' },
    { label: 'TRX Faucet', href: trxHref, icon: '💰' },
  ];
}

/**
 * Render the dropdown menu items.
 *
 * Every value is escaped: `trxHref` is derived from a request header, so it is
 * untrusted at this boundary even though it is normally a known host.
 *
 * No `role="menu"` here on purpose. That role promises an application menu with
 * roving tabindex and arrow-key navigation; this is a list of links, so plain
 * anchors inside a labelled group are both simpler and what a screen reader
 * announces correctly.
 */
export function renderAppMenuItems(trxHref: string = TRX_PUBLIC_ORIGIN): string {
  return appNavItems(trxHref)
    .map(
      ({ label, href, icon }) =>
        `<a href="${escapeHtml(href)}" class="nav-dropdown-item"><span class="nav-dropdown-icon" aria-hidden="true">${icon}</span><span>${escapeHtml(label)}</span></a>`,
    )
    .join('\n          ');
}

/**
 * Render the whole dropdown (trigger + menu).
 *
 * The trigger is a `<button aria-expanded>` toggled by `public/interactions.js`
 * / the portfolio's inline script — never a link, so it cannot be triggered as
 * a navigation by an accidental middle-click.
 */
export function renderAppSwitcher(
  triggerLabel: string,
  trxHref: string = TRX_PUBLIC_ORIGIN,
): string {
  if (!triggerLabel.trim()) throw new Error('app switcher needs a trigger label');
  return `<div class="nav-dropdown">
        <button type="button" class="nav-link nav-dropdown-trigger" aria-expanded="false" aria-haspopup="true">${escapeHtml(triggerLabel)} ▾</button>
        <div class="nav-dropdown-menu">
          ${renderAppMenuItems(trxHref)}
        </div>
      </div>`;
}
