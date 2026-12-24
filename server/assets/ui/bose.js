let boseData = null;
let boseBusy = false;
let boseError = '';

function boseRender() {
  const ready = !!boseData?.writable && !boseBusy;
  const signingIn = !!boseData?.login;
  q('audio-bose-name').textContent = boseData?.name || 'Bose';
  q('audio-bose-status').textContent = boseError || (boseData?.signedOut
    ? t('audio.bose.signedOut', 'Bose has ended the sign-in. Connect again to sign in.')
    : boseData?.paired ? t('audio.bt.connected', 'Connected') : '');
  q('audio-bose-connect').disabled = !ready;
  q('audio-bose-forget').hidden = !boseData?.paired;
  q('audio-bose-forget').disabled = !ready;
  q('audio-bose-login').hidden = !signingIn;
  q('audio-bose-finish').disabled = !ready;
  if (signingIn) q('audio-bose-link').href = boseData.login;
  else q('audio-bose-link').removeAttribute('href');
}

function boseErrorText(reason, list) {
  if (reason === 'address') return t('audio.bar.badAddress', 'Enter the local IPv4 address of the soundbar.');
  if (reason === 'save') return t('audio.bar.saveError', 'Could not save the soundbar connection.');
  if (reason === 'several') return t('audio.bose.several', 'More than one Bose speaker was found ({list}). Enter the address of the soundbar.', { list: list.join(', ') });
  if (reason === 'paste') return t('audio.bose.badPaste', 'This is not the address the sign-in ended on. It starts with {start}', { start: 'https://app.bose.com/auth/callback?' });
  if (reason === 'expired') return t('audio.bose.expired', 'This sign-in can no longer be used. Connect again.');
  if (reason === 'cloud') return t('audio.bose.cloud', 'The TV could not reach Bose. Check its Internet connection and try again.');
  if (reason === 'speaker') return t('audio.bose.speaker', 'The soundbar did not answer. Connect again with the Bose account it is set up with.');
  if (reason === 'notFound') return t('audio.bose.notFound', 'No Bose soundbar was found. Check that it is on and on the same network, or enter its address.');
  return t('audio.bar.wrong', 'Check the address and reconnect the soundbar.');
}

async function boseRequest(action) {
  if (boseBusy) return;
  boseBusy = true;
  boseRender();
  try {
    const options = { cache: 'no-store' };
    if (action) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(action);
    }
    const response = await fetch(api('/api/audio/bose'), options);
    const result = await response.json();
    if (typeof result.writable === 'boolean') boseData = result;
    boseError = result.ok ? '' : boseErrorText(result.reason, result.list || []);
    const host = q('audio-bose-host');
    if (result.ok && (action || (!host.value && document.activeElement !== host))) host.value = result.host || '';
    // The address holds a sign-in code: it does not stay on the page once used.
    if (!result.login) q('audio-bose-address').value = '';
    // Pairing or removing one decides whether the sound system's volume is offered.
    if (result.ok && action && action.action !== 'connect') loadAudioVolume();
  } catch (error) {
    boseError = error.message;
  } finally {
    boseBusy = false;
    boseRender();
  }
}

function boseConnect() {
  boseRequest({ action: 'connect', host: q('audio-bose-host').value.trim() });
}

function boseFinish() {
  boseRequest({ action: 'finish', address: q('audio-bose-address').value.trim() });
}

function boseViewChanged() {
  if (activeTab === 'audio' && !document.hidden && q('audio-bose')?.open) boseRequest();
}
