export const qs = (selector, root = document) => root.querySelector(selector);
export const qsa = (selector, root = document) => [
  ...root.querySelectorAll(selector),
];

export function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
}

export function createId(prefix = "a") {
  return `${prefix}${Math.random().toString(36).slice(2, 8)}`;
}
