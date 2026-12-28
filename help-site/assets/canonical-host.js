// Sends visitors of the production *.pages.dev address to help.hellomaal.com.
// Branch previews (<branch>.hellomaal-help.pages.dev) stay reachable for review.
if (location.hostname === 'hellomaal-help.pages.dev') {
  location.replace('https://help.hellomaal.com' + location.pathname + location.search + location.hash);
}
