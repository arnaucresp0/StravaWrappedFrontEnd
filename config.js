// Which backend each frontend deployment talks to.
//   production  -> main branch on Netlify (workout-wrapped-cat.netlify.app)
//   staging     -> develop branch deploy (develop--<site>.netlify.app) and deploy previews
//   local       -> python -m http.server / Live Server on localhost
window.APP_CONFIG = (() => {
  const API = {
    production: "https://strava-wrapped-backend.onrender.com",
    // TODO: set to the URL of the Render service that tracks `develop`
    staging: "https://REPLACE-WITH-STAGING-SERVICE.onrender.com",
    local: "http://localhost:8000",
  };
  const host = window.location.hostname;
  let env = "production";
  if (host === "localhost" || host === "127.0.0.1") env = "local";
  else if (host.includes("--")) env = "staging"; // Netlify branch deploys / previews
  return { env, API: API[env] };
})();
