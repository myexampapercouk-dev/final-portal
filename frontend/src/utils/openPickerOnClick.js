// Date and time boxes open their calendar / clock when clicked anywhere in the box,
// not only on the small icon at the right. One listener covers every form on the site.
export default function openPickerOnClick() {
  document.addEventListener('click', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'INPUT' || !['date', 'time', 'datetime-local'].includes(el.type)) return;
    if (el.disabled || el.readOnly || !el.showPicker) return;
    try { el.showPicker(); } catch (err) { /* the browser refused; typing still works */ }
  });
}
