/**
 * The stored appearance, applied before the first paint so the page never flashes.
 * Dark unless the user chose light, or "auto" to follow the system (owner, 2026-12-22).
 */
export const themeStorageKey = 'theme';

const script = `try{var t=localStorage.getItem('${themeStorageKey}');if(t!=='auto')document.documentElement.dataset.theme=t==='light'?'light':'dark'}catch(e){document.documentElement.dataset.theme='dark'}`;

export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
