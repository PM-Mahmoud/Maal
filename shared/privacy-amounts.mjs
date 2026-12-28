/**
 * Privacy mode for assistive technology. CSS blurs every `.mh-amount`; blur does
 * nothing for a screen reader, which would still read the exact figure out.
 * While privacy mode is on, this gives each amount the accessible name "Hidden"
 * (DESIGN.md section 8), including amounts React renders later, and puts
 * everything back when it is turned off. The look does not change.
 *
 * One place rather than an aria attribute on each of the ~280 amounts, so a new
 * amount is covered as soon as it carries the class. Elements that already set
 * aria-hidden themselves are left alone.
 */
const AMOUNT = ".mh-amount";
const MARK = "data-amount-hidden";
// A field the member is editing must stay readable, and aria-hidden must never
// cover something that can take focus.
const INTERACTIVE = "input, select, textarea, button, a[href], [tabindex]";
// role="img" would break the meaning of these, so they are hidden outright.
const KEEPS_ROLE = new Set(["TD", "TH", "DD", "DT", "LI"]);

function hide(el) {
  if (el.hasAttribute(MARK) || el.hasAttribute("aria-hidden")) return;
  if (el.matches(INTERACTIVE) || el.querySelector(INTERACTIVE)) return;
  if (KEEPS_ROLE.has(el.tagName) || el.hasAttribute("role") || el.hasAttribute("aria-label")) {
    el.setAttribute(MARK, "aria-hidden");
    el.setAttribute("aria-hidden", "true");
  } else {
    el.setAttribute(MARK, "label");
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", "Hidden");
  }
}

function show(el) {
  if (el.getAttribute(MARK) === "label") {
    el.removeAttribute("role");
    el.removeAttribute("aria-label");
  } else el.removeAttribute("aria-hidden");
  el.removeAttribute(MARK);
}

function hideWithin(node) {
  if (node.nodeType !== 1) return;
  if (node.matches(AMOUNT)) hide(node);
  node.querySelectorAll(AMOUNT).forEach(hide);
}

let observer = null;

/** Turn the screen-reader side of privacy mode on or off for the whole page. */
export function setAmountsHidden(on, doc = document, Observer = MutationObserver) {
  if (observer) { observer.disconnect(); observer = null; }
  const root = doc.documentElement;
  if (!on) {
    root.querySelectorAll(`[${MARK}]`).forEach(show);
    return;
  }
  hideWithin(root);
  observer = new Observer((changes) => {
    for (const change of changes) {
      if (change.type === "childList") change.addedNodes.forEach(hideWithin);
      else if (change.target.matches(AMOUNT)) hide(change.target);
      else if (change.target.hasAttribute(MARK)) show(change.target);
    }
  });
  observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
}
