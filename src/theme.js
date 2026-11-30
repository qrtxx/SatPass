// The colour theme: dark by default, light if the user picked it. index.html applies the saved choice before the
// first paint; this module reads and changes it afterwards.
const KEY = 'satpass.theme'

export function getTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

export function setTheme(theme) {
  document.documentElement.dataset.theme = theme
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    // storage blocked (e.g. private mode): the choice lasts until the page is reloaded
  }
}
