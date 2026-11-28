import { backend, backendEnabled, query } from './recipe-store.js';

export function setStatus(element, message = '', error = false) {
  element.textContent = message;
  element.dataset.error = String(error);
}

export function initAccount() {
  const button = document.querySelector('#accountButton');
  let session;
  let admin = false;
  let connection;
  let accessRequest = 0;
  const controls = {
    get isAdmin() { return admin; },
    update: (root = document) => {
      root.querySelectorAll('[data-recipe-admin]').forEach(element => { element.hidden = !admin; });
    },
  };
  if (!backendEnabled) return controls;

  const dialog = document.createElement('dialog');
  dialog.className = 'work-dialog account-dialog';
  dialog.setAttribute('aria-labelledby', 'accountTitle');
  dialog.innerHTML = `
    <h2 id="accountTitle">Anmelden</h2>
    <form class="work-form">
      <label class="work-field">E-Mail<input name="email" type="email" autocomplete="username" required></label>
      <label class="work-field">Passwort<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="work-status" role="status"></p>
      <div class="work-actions"><button class="button primary-button" type="submit">Anmelden</button><button class="button" type="button">Schließen</button></div>
    </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const submit = form.querySelector('[type=submit]');
  const status = form.querySelector('[role=status]');
  button.hidden = false;
  controls.openLogin = () => {
    if (dialog.open) return;
    setStatus(status);
    dialog.showModal();
  };

  function showAccess(nextSession, nextAdmin) {
    session = nextSession;
    admin = nextAdmin;
    button.textContent = session ? 'Abmelden' : 'Anmelden';
    controls.update();
  }

  async function resolveAccess(client, nextSession) {
    const request = ++accessRequest;
    let allowed = false;
    try {
      if (nextSession) allowed = await query(client.rpc('kcooks_is_admin')) === true;
      if (request === accessRequest) showAccess(nextSession, allowed);
      return allowed;
    } catch (error) {
      if (request === accessRequest) showAccess(nextSession, false);
      throw error;
    }
  }

  function connect() {
    connection ??= backend().then(client => {
      client.auth.onAuthStateChange((event, nextSession) => {
        // Wait for Supabase Auth to release its session lock before calling the Data API.
        setTimeout(() => {
          resolveAccess(client, nextSession).catch(() => {
            if (dialog.open) setStatus(status, 'Die Berechtigung konnte nicht geprüft werden.', true);
          });
        }, 0);
      });
      return client;
    }).catch(error => {
      connection = undefined;
      throw error;
    });
    return connection;
  }

  button.addEventListener('click', async () => {
    if (!session) {
      controls.openLogin();
      return;
    }
    button.disabled = true;
    try {
      const client = await connect();
      await query(client.auth.signOut({ scope: 'local' }));
      accessRequest++;
      showAccess(null, false);
    } catch {
      setStatus(status, 'Die Abmeldung ist fehlgeschlagen. Bitte versuche es erneut.', true);
      dialog.showModal();
    } finally {
      button.disabled = false;
    }
  });
  form.querySelector('[type=button]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => form.reset());
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    submit.disabled = true;
    setStatus(status, 'Anmeldung läuft …');
    try {
      const client = await connect();
      const data = await query(client.auth.signInWithPassword({ email, password }));
      if (await resolveAccess(client, data.session)) {
        if (dialog.open) dialog.close();
      } else {
        setStatus(status, 'Dieses Konto hat keine Berechtigung zur Rezeptverwaltung.', true);
      }
    } catch (error) {
      setStatus(status, error?.status === 400 || error?.status === 422
        ? 'E-Mail oder Passwort konnte nicht bestätigt werden.'
        : 'Die Anmeldung ist gerade nicht verfügbar. Bitte versuche es erneut.', true);
    } finally {
      form.elements.password.value = '';
      submit.disabled = false;
    }
  });
  connect().catch(() => {});
  return controls;
}
