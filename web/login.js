'use strict';
const $ = id => document.getElementById(id);
let mode = 'login';
function setMode(nextMode) {
  mode = nextMode;
  const registering = mode === 'register';
  $('authTitle').textContent = registering ? 'Sei dabei' : 'Willkommen zurück';
  $('authSubmit').textContent = registering ? 'Konto erstellen' : 'Anmelden';
  $('registerName').hidden = !registering;
  $('registerDisplayName').required = registering;
  $('authPassword').autocomplete = registering ? 'new-password' : 'current-password';
  $('switchAuth').textContent = registering ? 'Schon dabei? Anmelden' : 'Neu dabei? Konto erstellen';
  $('authHelp').textContent = registering ? 'Passwort mit mindestens 12 Zeichen. Dein Anzeigename, Fortschritt, Likes und Kommentare sind für angemeldete Mitglieder sichtbar. Deine E-Mail-Adresse bleibt privat.' : 'Melde dich mit deinem Benutzerkonto an.';
  $('authError').textContent = '';
}
$('switchAuth').addEventListener('click',() => setMode(mode === 'login' ? 'register' : 'login'));
$('authForm').addEventListener('submit',async event => {
  event.preventDefault();
  $('authSubmit').disabled = true;
  $('switchAuth').disabled = true;
  $('authError').textContent = '';
  try {
    const response = await fetch('/api/auth/' + mode,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:$('authEmail').value,password:$('authPassword').value,name:$('registerDisplayName').value,remember:$('authRemember').checked})
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Die Anmeldung hat nicht geklappt. Bitte versuche es erneut.');
    $('authPassword').value = '';
    const requested = new URLSearchParams(location.search).get('next') || '/';
    const destination = new URL(requested,location.origin);
    const safeDestination = destination.origin === location.origin && ['/', '/index.html'].includes(destination.pathname) ? destination.pathname + destination.search + destination.hash : '/';
    location.replace(safeDestination);
  } catch (error) {
    $('authError').textContent = error.message;
  } finally {
    $('authSubmit').disabled = false;
    $('switchAuth').disabled = false;
  }
});
