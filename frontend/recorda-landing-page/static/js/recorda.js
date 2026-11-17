// Scenario buttons: reflect which one is active (HTMX does the swap).
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-pressed', x === b));
}));
// Nav gains a hairline only after scrolling.
const nav = document.querySelector('.nav');
addEventListener('scroll', () => nav.classList.toggle('is-stuck', scrollY > 8), { passive: true });
