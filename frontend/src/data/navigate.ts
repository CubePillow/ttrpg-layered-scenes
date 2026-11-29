/** Goes to another page of the app. Its own module, so tests can follow where a page sends the players. */
export const goTo = (url: string) => window.location.assign(url)
