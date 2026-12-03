// Which backend each frontend deployment talks to.
//   production  -> main branch on Netlify (workout-wrapped-cat.netlify.app)
//   staging     -> develop branch on its own Netlify site (workout-wrapped-cat-dev.netlify.app)
//                  and any Netlify deploy preview / branch deploy (<x>--<site>.netlify.app)
//   local       -> python -m http.server / Live Server on localhost
const STAGING_HOSTS = ["workout-wrapped-cat-dev.netlify.app"];

window.APP_CONFIG = (() => {
  const API = {
    production: "https://strava-wrapped-backend.onrender.com",
    staging: "https://stravawrapped.onrender.com", // Render service tracking `develop`
    local: "http://localhost:8000",
  };
  const host = window.location.hostname;
  let env = "production";
  if (host === "localhost" || host === "127.0.0.1") env = "local";
  else if (STAGING_HOSTS.includes(host) || host.includes("--")) env = "staging";
  return { env, API: API[env] };
})();
