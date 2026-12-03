import type { Plugin } from 'vite';

const themeBoot = `<style>
      html { background-color: var(--canvas, #FAFAFA); }
      html.dark { background-color: var(--canvas, #0F1012); }
    </style>
    <script>
      (function () {
        try {
          var root = document.documentElement;
          var saved = localStorage.getItem('dailyos-appearance');
          var pref = saved ? (JSON.parse(saved).state || {}).theme : 'system';
          var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
          root.classList.toggle('dark', dark);
          var cache = localStorage.getItem('dailyos-theme-vars');
          if (!cache) return;
          var vars = JSON.parse(cache)[dark ? 'dark' : 'light'] || {};
          Object.keys(vars).forEach(function (name) {
            if (/^--[a-z-]+$/.test(name) && typeof vars[name] === 'string') root.style.setProperty(name, vars[name]);
          });
        } catch { /* The stylesheet provides the default palette. */ }
      })();
    </script>`;

export function inlineThemeBoot(): Plugin {
  let demo = false;
  return {
    name: 'dailyos-theme-boot',
    configResolved(config) {
      demo = config.env.VITE_DEMO_MODE === 'true';
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => {
        if (!demo) return html.replace('<!-- dailyos-theme-boot -->', themeBoot);
        const localThemeBoot = themeBoot.replace(/'dailyos-(appearance|theme-vars)'/g, "'dailyos-demo:dailyos-$1'");
        return html.replace('<!-- dailyos-theme-boot -->', localThemeBoot)
          .replace(/^\s*<link (?:rel="preconnect" href="https:\/\/fonts\.(?:googleapis|gstatic)\.com"|id="dailyos-fonts")[^>]*>\r?\n/gm, '');
      },
    },
  };
}
