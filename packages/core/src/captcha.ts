const VENDORS = [
  { vendor: "Cloudflare Turnstile", source: /^https:\/\/challenges\.cloudflare\.com\/turnstile\//, markers: '.cf-turnstile, input[name="cf-turnstile-response"]' },
  { vendor: "reCAPTCHA", source: /^https:\/\/www\.(google\.com|recaptcha\.net)\/recaptcha\//, markers: '.g-recaptcha, input[name="g-recaptcha-response"]' },
  { vendor: "hCaptcha", source: /^https:\/\/([a-z0-9-]+\.)?hcaptcha\.com\//, markers: '.h-captcha, input[name="h-captcha-response"]' },
];

export function captchaVendor(url: string): string | null {
  return VENDORS.find(({ source }) => source.test(url))?.vendor ?? null;
}

const MARKERS = JSON.stringify(VENDORS.map(({ vendor, markers }) => [vendor, markers]));

export const HOLDS_CAPTCHA = `(vendor) => document.querySelector(new Map(${MARKERS}).get(vendor)) !== null`;

export const reportCaptchaForms = (binding: string) => `(() => {
  const report = window[${JSON.stringify(binding)}];
  const SENDS = "button:not([type=button i]):not([type=reset i]), input[type=submit i], input[type=image i]";
  const PRESSED = "button, input[type=submit i], input[type=image i], input[type=button i], [role=button]";
  const nearest = (marker, controls) => controls.find((c) => marker.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) ?? controls.at(-1);
  const sentBy = (marker) => {
    if (marker.matches(PRESSED)) return marker;
    const form = marker.closest("form");
    if (form) {
      const sends = [...form.elements, ...form.querySelectorAll("input[type=image i]")].filter((c) => c.matches(SENDS));
      if (sends.length > 0) return nearest(marker, sends);
    }
    for (let scope = marker.parentElement; scope && scope !== document.documentElement; scope = scope.parentElement) {
      const controls = [...scope.querySelectorAll(PRESSED)];
      if (controls.length > 0) return nearest(marker, controls);
    }
    return null;
  };
  const tell = (sent) => {
    for (const [vendor, markers] of ${MARKERS}) if ([...document.querySelectorAll(markers)].some(sent)) report(vendor, location.href);
  };
  document.addEventListener("submit", (e) => tell((marker) => marker.closest("form") === e.target && (!e.submitter || e.submitter === sentBy(marker))), true);
  document.addEventListener("click", (e) => {
    const pressed = e.target instanceof Element ? e.target.closest(PRESSED) : null;
    if (pressed) tell((marker) => pressed === sentBy(marker) && (pressed === marker || !(pressed.form && pressed.matches(SENDS))));
  }, true);
})()`;
