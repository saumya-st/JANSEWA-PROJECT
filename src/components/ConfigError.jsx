// Rendered by main.jsx instead of the app when required build-time
// configuration is missing. Deliberately has no Firebase, router or theme
// dependencies so it works on a deployment where none of them can start.
export const ConfigError = ({ missing }) => (
  <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
    <div className="max-w-xl w-full bg-card border border-border rounded-xl p-8 shadow-sm">
      <h1 className="text-2xl font-bold mb-2">Configuration required</h1>
      <p className="text-muted-foreground mb-6">
        This deployment of Jansewa was built without its Firebase settings, so it cannot sign
        users in or load issues. The following environment variables are missing:
      </p>

      <ul className="mb-6 space-y-1">
        {missing.map((name) => (
          <li key={name}>
            <code className="px-2 py-1 rounded bg-muted text-sm">{name}</code>
          </li>
        ))}
      </ul>

      <p className="text-sm text-muted-foreground">
        Add them in your hosting provider (for Vercel: Project Settings, Environment Variables),
        then redeploy. Vite reads these values at build time, so a redeploy is required for
        them to take effect. See <code>.env.example</code> in the repository for the full
        list and where to find each value.
      </p>
    </div>
  </main>
);
