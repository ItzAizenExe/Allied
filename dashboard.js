const express = require('express');
const session = require('express-session');
const axios = require('axios');

module.exports = function startDashboard(client) {
  const app = express();
  const PORT = process.env.PORT || 3000;

  app.use(express.urlencoded({ extended: true }));
  app.use(
    session({
      secret: process.env.SESSION_SECRET || 'allied-dashboard-secret',
      resave: false,
      saveUninitialized: false,
    })
  );

  const CLIENT_ID = process.env.CLIENT_ID;
  const CLIENT_SECRET = process.env.CLIENT_SECRET;
  const REDIRECT_URI = process.env.REDIRECT_URI;

  const pageShell = (title, body) => `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>${title} | Allied Dashboard</title>
      <style>
        body {
          margin: 0;
          font-family: system-ui, -apple-system, sans-serif;
          background: #0d0d12;
          color: #f1f1f5;
          display: flex;
          justify-content: center;
          padding: 40px 16px;
        }
        .card {
          width: 100%;
          max-width: 720px;
          background: #16161f;
          border: 1px solid #282838;
          border-radius: 12px;
          padding: 28px;
        }
        h1, h2 { margin-top: 0; }
        .btn {
          display: inline-block;
          background: #5865f2;
          color: #fff;
          text-decoration: none;
          padding: 10px 18px;
          border-radius: 8px;
          font-weight: 600;
          border: none;
          cursor: pointer;
        }
        .btn:hover { opacity: 0.9; }
        .btn-out { background: #2d2d3d; }
        .guild {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 14px;
          margin-top: 10px;
          background: #1e1e2b;
          border: 1px solid #2f2f42;
          border-radius: 8px;
        }
        .top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 20px;
        }
        .muted { color: #a0a0b5; font-size: 14px; }
      </style>
    </head>
    <body>
      <div class="card">${body}</div>
    </body>
    </html>
  `;

  app.get('/health', (req, res) => res.send('OK'));

  app.get('/', (req, res) => {
    if (req.session.user) return res.redirect('/dashboard');
    res.send(
      pageShell(
        'Home',
        `
        <h1>Allied Bot Dashboard</h1>
        <p class="muted">Log in with Discord to view and manage servers where you are an admin.</p>
        <a class="btn" href="/login">Login with Discord</a>
        `
      )
    );
  });

  app.get('/login', (req, res) => {
    const url =
      `https://discord.com/api/oauth2/authorize` +
      `?client_id=${encodeURIComponent(CLIENT_ID)}` +
      `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
      `&response_type=code&scope=identify%20guilds`;
    res.redirect(url);
  });

  app.get('/callback', async (req, res) => {
    const code = req.query.code;
    if (!code) return res.redirect('/');

    try {
      const tokenRes = await axios.post(
        'https://discord.com/api/oauth2/token',
        new URLSearchParams({
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          grant_type: 'authorization_code',
          code,
          redirect_uri: REDIRECT_URI,
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      );

      const accessToken = tokenRes.data.access_token;
      const [userRes, guildsRes] = await Promise.all([
        axios.get('https://discord.com/api/users/@me', {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
        axios.get('https://discord.com/api/users/@me/guilds', {
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      ]);

      req.session.user = userRes.data;
      req.session.guilds = guildsRes.data;
      res.redirect('/dashboard');
    } catch (err) {
      console.error('OAuth2 error:', err.response?.data || err.message);
      res.status(500).send(pageShell('Error', `<h2>Login failed</h2><p class="muted">Check your REDIRECT_URI, CLIENT_ID, and CLIENT_SECRET in Railway Variables.</p><a class="btn" href="/">Back</a>`));
    }
  });

  app.get('/dashboard', (req, res) => {
    if (!req.session.user) return res.redirect('/login');

    const adminGuilds = (req.session.guilds || []).filter((g) => {
      const perms = BigInt(g.permissions || 0);
      const isAdmin = (perms & BigInt(0x8)) === BigInt(0x8);
      const canManage = (perms & BigInt(0x20)) === BigInt(0x20);
      return (isAdmin || canManage) && client.guilds.cache.has(g.id);
    });

    const listHtml = adminGuilds.length
      ? adminGuilds
          .map(
            (g) => `
            <div class="guild">
              <div>
                <strong>${g.name}</strong>
                <div class="muted">ID: ${g.id}</div>
              </div>
              <a class="btn" href="/dashboard/${g.id}">Manage</a>
            </div>
          `
          )
          .join('')
      : `<p class="muted">No shared servers found where you have Admin or Manage Server permission.</p>`;

    res.send(
      pageShell(
        'Servers',
        `
        <div class="top">
          <h2>Welcome, ${req.session.user.username}</h2>
          <a class="btn btn-out" href="/logout">Logout</a>
        </div>
        <p class="muted">Select a server to view status:</p>
        ${listHtml}
        `
      )
    );
  });

  app.get('/dashboard/:guildId', (req, res) => {
    if (!req.session.user) return res.redirect('/login');
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.redirect('/dashboard');

    res.send(
      pageShell(
        guild.name,
        `
        <div class="top">
          <h2>${guild.name}</h2>
          <a class="btn btn-out" href="/dashboard">Back</a>
        </div>
        <p class="muted">Members: <strong>${guild.memberCount}</strong></p>
        <p class="muted">Bot Status: <strong>Online</strong></p>
        <p class="muted">Your dashboard is live! Tell me which settings (like Welcome Message, Prefix, or Auto-Role) you want added here next.</p>
        `
      )
    );
  });

  app.get('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/'));
  });

  app.listen(PORT, () => {
    console.log(`Dashboard running on port ${PORT}`);
  });
};
