const form = document.getElementById('analyze-form');
const photoInput = document.getElementById('photo-input');
const audioInput = document.getElementById('audio-input');
const textInput = document.getElementById('text-input');
const uploadPrompt = document.getElementById('upload-prompt');
const photoPreviewWrap = document.getElementById('photo-preview-wrap');
const photoPreview = document.getElementById('photo-preview');
const removePhotoBtn = document.getElementById('remove-photo-btn');
const recordBtn = document.getElementById('record-btn');
const recordTimer = document.getElementById('record-timer');
const audioPreviewWrap = document.getElementById('audio-preview-wrap');
const audioPreview = document.getElementById('audio-preview');
const removeAudioBtn = document.getElementById('remove-audio-btn');
const demoBtn = document.getElementById('demo-btn');
const printBtn = document.getElementById('print-btn');
const printDate = document.getElementById('print-date');

const patientAgeInput = document.getElementById('patient-age');
const patientPregnantInput = document.getElementById('patient-pregnant');
const patientAllergiesInput = document.getElementById('patient-allergies');
const patientConditionsOther = document.getElementById('patient-conditions-other');
const patientContextBar = document.getElementById('patient-context-bar');

const suggestedQuestions = document.getElementById('suggested-questions');
const chatMessages = document.getElementById('chat-messages');
const followupForm = document.getElementById('followup-form');
const followupInput = document.getElementById('followup-input');
const followupSendBtn = document.getElementById('followup-send-btn');

let lastAnalysisData = null;
let followupHistory = [];

let mediaRecorder = null;
let audioChunks = [];
let recordedAudioBlob = null;
let recordedAudioUrl = null;
let recordInterval = null;
let recordSeconds = 0;

const apiStatus = document.getElementById('api-status');
const loadingBox = document.getElementById('loading-box');
const errorBox = document.getElementById('error-box');
const resultsSection = document.getElementById('results-section');

const urgencyBanner = document.getElementById('urgency-banner');
const urgencyIcon = document.getElementById('urgency-icon');
const urgencyBadge = document.getElementById('urgency-badge');
const urgencyLabel = document.getElementById('urgency-label');
const urgencyReason = document.getElementById('urgency-reason');
const actionsCard = document.getElementById('actions-card');
const actionsList = document.getElementById('actions-list');

const themeToggle = document.getElementById('theme-toggle');
const themeIcon = document.getElementById('theme-icon');
const themeText = document.getElementById('theme-text');

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  themeIcon.textContent = isDark ? '☀️' : '🌙';
  themeText.textContent = isDark ? 'Light' : 'Dark';
  themeToggle.setAttribute(
    'aria-label',
    isDark ? 'Switch to light theme' : 'Switch to dark theme'
  );
  localStorage.setItem('rxclarity-theme', isDark ? 'dark' : 'light');
}

applyTheme(localStorage.getItem('rxclarity-theme') === 'dark' ? 'dark' : 'light');
themeToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

const interactionsCard = document.getElementById('interactions-card');
const interactionsList = document.getElementById('interactions-list');
const medicinesTbody = document.getElementById('medicines-tbody');
const unverifiedCard = document.getElementById('unverified-card');
const unverifiedList = document.getElementById('unverified-list');
const summaryText = document.getElementById('summary-text');
const demoTag = document.getElementById('demo-tag');

// 1. Check if the server and Gemini API key are ready
async function checkServerHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    if (data.hasApiKey) {
      apiStatus.textContent = 'Gemini AI: Ready';
      apiStatus.className = 'api-status ready';
    } else {
      apiStatus.textContent = 'No API Key Yet (Demo Mode Available)';
      apiStatus.className = 'api-status no-key';
    }
  } catch {
    apiStatus.textContent = 'Server Offline';
    apiStatus.className = 'api-status';
  }
}

checkServerHealth();

// 2. Show a preview when the user picks a prescription photo
photoInput.addEventListener('change', () => {
  const file = photoInput.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (e) => {
    photoPreview.src = e.target.result;
    uploadPrompt.classList.add('hidden');
    photoPreviewWrap.classList.remove('hidden');
  };
  reader.readAsDataURL(file);
});

removePhotoBtn.addEventListener('click', (e) => {
  e.preventDefault();
  photoInput.value = '';
  photoPreview.src = '';
  photoPreviewWrap.classList.add('hidden');
  uploadPrompt.classList.remove('hidden');
});

// 2b. Record or upload a voice note
function clearAudioSelection() {
  if (recordedAudioUrl) {
    URL.revokeObjectURL(recordedAudioUrl);
    recordedAudioUrl = null;
  }
  recordedAudioBlob = null;
  audioInput.value = '';
  audioPreview.src = '';
  audioPreviewWrap.classList.add('hidden');
}

function formatTime(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = String(totalSeconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

recordBtn.addEventListener('click', async () => {
  // Stop recording if currently active
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    errorBox.textContent = 'Your browser does not support microphone recording. Please upload an audio file instead.';
    errorBox.classList.remove('hidden');
    return;
  }

  try {
    errorBox.classList.add('hidden');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);

    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) audioChunks.push(event.data);
    };

    mediaRecorder.onstop = () => {
      clearInterval(recordInterval);
      recordTimer.classList.add('hidden');
      recordBtn.classList.remove('recording');
      recordBtn.textContent = '🎙️ Record Voice Note';

      // Stop microphone access light
      stream.getTracks().forEach((track) => track.stop());

      clearAudioSelection();
      const mimeType = mediaRecorder.mimeType || 'audio/webm';
      recordedAudioBlob = new Blob(audioChunks, { type: mimeType });
      recordedAudioUrl = URL.createObjectURL(recordedAudioBlob);
      audioPreview.src = recordedAudioUrl;
      audioPreviewWrap.classList.remove('hidden');
    };

    mediaRecorder.start();
    recordSeconds = 0;
    recordTimer.textContent = '0:00';
    recordTimer.classList.remove('hidden');
    recordBtn.classList.add('recording');
    recordBtn.textContent = '⏹️ Stop Recording';

    recordInterval = setInterval(() => {
      recordSeconds += 1;
      recordTimer.textContent = formatTime(recordSeconds);
    }, 1000);
  } catch (err) {
    errorBox.textContent = 'Could not access microphone: ' + (err.message || 'Permission denied');
    errorBox.classList.remove('hidden');
  }
});

audioInput.addEventListener('change', () => {
  const file = audioInput.files[0];
  if (!file) return;
  if (recordedAudioUrl) {
    URL.revokeObjectURL(recordedAudioUrl);
  }
  recordedAudioBlob = null;
  recordedAudioUrl = URL.createObjectURL(file);
  audioPreview.src = recordedAudioUrl;
  audioPreviewWrap.classList.remove('hidden');
});

removeAudioBtn.addEventListener('click', (e) => {
  e.preventDefault();
  clearAudioSelection();
});

function getPatientInfo() {
  const checkedConditions = Array.from(
    document.querySelectorAll('input[name="condition"]:checked')
  ).map((el) => el.value);

  const otherText = patientConditionsOther.value.trim();
  if (otherText) {
    otherText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((c) => checkedConditions.push(c));
  }

  return {
    age: patientAgeInput.value.trim(),
    pregnant: patientPregnantInput.value,
    allergies: patientAllergiesInput.value.trim(),
    conditions: checkedConditions,
  };
}

// 3. Submit user input to /api/analyze
form.addEventListener('submit', async (e) => {
  e.preventDefault();

  const formData = new FormData();
  if (photoInput.files[0]) formData.append('photo', photoInput.files[0]);
  if (recordedAudioBlob) {
    formData.append('audio', recordedAudioBlob, 'voice-note.webm');
  } else if (audioInput.files[0]) {
    formData.append('audio', audioInput.files[0]);
  }
  if (textInput.value.trim()) formData.append('text', textInput.value.trim());
  formData.append('patientInfo', JSON.stringify(getPatientInfo()));

  await runAnalysis(formData);
});

// 4. "Try an example" button
demoBtn.addEventListener('click', async () => {
  const formData = new FormData();
  formData.append('demo', 'true');
  formData.append('patientInfo', JSON.stringify(getPatientInfo()));
  await runAnalysis(formData);
});

async function runAnalysis(formData) {
  errorBox.classList.add('hidden');
  resultsSection.classList.add('hidden');
  loadingBox.classList.remove('hidden');

  try {
    const res = await fetch('/api/analyze', {
      method: 'POST',
      body: formData,
    });
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Could not analyze input.');
    }

    renderResults(data);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
  } finally {
    loadingBox.classList.add('hidden');
  }
}

// 5. Display the results cleanly on the page
function renderResults(data) {
  // Urgency banner (words + clear level)
  const allowedLevels = ['HIGH', 'MODERATE', 'LOW', 'NEEDS_VERIFICATION'];
  const level = allowedLevels.includes(data.urgencyLevel)
    ? data.urgencyLevel
    : 'NEEDS_VERIFICATION';

  const urgencyIcons = {
    HIGH: '⚠️',
    NEEDS_VERIFICATION: '🔍',
    MODERATE: 'ℹ️',
    LOW: '✅',
  };

  urgencyBanner.className = `urgency-banner urgency-${level}`;
  urgencyIcon.textContent = urgencyIcons[level] || '🔍';
  urgencyBadge.textContent = level.replace('_', ' ');
  urgencyLabel.textContent = data.urgencyLabel || 'Urgency Level';
  urgencyReason.textContent = data.urgencyReason || '';

  // Demo badge
  if (data.isDemo) {
    demoTag.classList.remove('hidden');
  } else {
    demoTag.classList.add('hidden');
  }

  // Patient context bar (if any patient info was entered)
  const patientInfo = getPatientInfo();
  const patientParts = [];
  if (patientInfo.age) patientParts.push(`Age: ${patientInfo.age}`);
  if (patientInfo.pregnant) patientParts.push(`Pregnancy: ${patientInfo.pregnant}`);
  if (patientInfo.allergies) patientParts.push(`Allergies: ${patientInfo.allergies}`);
  if (patientInfo.conditions.length > 0) {
    patientParts.push(`Conditions: ${patientInfo.conditions.join(', ')}`);
  }

  if (patientParts.length > 0) {
    patientContextBar.textContent = 'Patient context: ' + patientParts.join(' • ');
    patientContextBar.classList.remove('hidden');
  } else {
    patientContextBar.textContent = '';
    patientContextBar.classList.add('hidden');
  }

  // What to do now (3 to 5 ranked actions)
  actionsList.textContent = '';
  const actions = Array.isArray(data.actions) ? data.actions.slice(0, 5) : [];
  if (actions.length > 0) {
    actionsCard.classList.remove('hidden');
    actions.forEach((stepText) => {
      const li = document.createElement('li');
      li.textContent = stepText;
      actionsList.appendChild(li);
    });
  } else {
    actionsCard.classList.add('hidden');
  }

  // Dangerous medicine warnings
  interactionsList.textContent = '';
  if (Array.isArray(data.interactions) && data.interactions.length > 0) {
    interactionsCard.classList.remove('hidden');
    data.interactions.forEach((item) => {
      const box = document.createElement('div');
      box.className = 'interaction-item';

      const title = document.createElement('div');
      title.className = 'interaction-title';
      title.textContent = `${item.severity || 'WARNING'}: ${item.medicines}`;

      const reason = document.createElement('div');
      reason.textContent = item.reason;

      const whyLine = document.createElement('div');
      whyLine.className = 'why-decision';
      const whyStrong = document.createElement('strong');
      whyStrong.textContent = 'Why this decision: ';
      whyLine.appendChild(whyStrong);
      whyLine.appendChild(
        document.createTextNode(item.whyDecision || 'Not verified')
      );

      box.appendChild(title);
      box.appendChild(reason);
      box.appendChild(whyLine);
      interactionsList.appendChild(box);
    });
  } else {
    interactionsCard.classList.add('hidden');
  }

  // Medicines table
  medicinesTbody.textContent = '';
  const meds = Array.isArray(data.medicines) ? data.medicines : [];
  if (meds.length === 0) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.textContent = 'No medicines could be identified. Status: Not verified.';
    row.appendChild(cell);
    medicinesTbody.appendChild(row);
  } else {
    meds.forEach((med) => {
      const row = document.createElement('tr');

      const nameTd = document.createElement('td');
      nameTd.textContent = med.name || 'Not verified';
      nameTd.style.fontWeight = '700';

      const doseTd = document.createElement('td');
      doseTd.textContent = med.dose || 'Not verified';

      const schedTd = document.createElement('td');
      schedTd.textContent = med.schedule || 'Not verified';

      const statusTd = document.createElement('td');
      const pill = document.createElement('span');
      const isVerified = (med.status || '').toLowerCase() === 'verified';
      pill.className = `status-pill ${isVerified ? 'status-verified' : 'status-unverified'}`;
      pill.textContent = isVerified ? 'Verified' : 'Not verified';
      statusTd.appendChild(pill);

      const notesTd = document.createElement('td');
      notesTd.textContent = med.notes || '';

      row.appendChild(nameTd);
      row.appendChild(doseTd);
      row.appendChild(schedTd);
      row.appendChild(statusTd);
      row.appendChild(notesTd);
      medicinesTbody.appendChild(row);
    });
  }

  // Unverified items list
  unverifiedList.textContent = '';
  if (Array.isArray(data.unverifiedItems) && data.unverifiedItems.length > 0) {
    unverifiedCard.classList.remove('hidden');
    data.unverifiedItems.forEach((item) => {
      const li = document.createElement('li');
      li.textContent = item;
      unverifiedList.appendChild(li);
    });
  } else {
    unverifiedCard.classList.add('hidden');
  }

  // Summary
  summaryText.textContent = data.summary || '';

  // Save current prescription + patient data and reset follow-up chat
  lastAnalysisData = { ...data, patientInfo };
  followupHistory = [];
  chatMessages.textContent = '';
  chatMessages.classList.add('hidden');
  followupInput.value = '';

  resultsSection.classList.remove('hidden');
  resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// 6. Print a one-page card for a doctor
printBtn.addEventListener('click', () => {
  printDate.textContent = 'Generated: ' + new Date().toLocaleString();
  window.print();
});

// 7. Follow-up chat grounded strictly in the analyzed prescription
function appendChatBubble(role, text) {
  chatMessages.classList.remove('hidden');
  const bubble = document.createElement('div');
  bubble.className = `chat-bubble ${role}`;
  bubble.textContent = text;
  chatMessages.appendChild(bubble);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  return bubble;
}

async function sendFollowupQuestion(questionText) {
  const question = (questionText || '').trim();
  if (!question || !lastAnalysisData) return;

  appendChatBubble('user', question);
  followupInput.value = '';
  followupSendBtn.disabled = true;

  const pendingBubble = appendChatBubble('assistant', 'Checking your summary...');

  try {
    const res = await fetch('/api/followup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        analysisData: lastAnalysisData,
        history: followupHistory,
      }),
    });
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Could not answer follow-up question.');
    }

    const answer = data.answer || 'Not verified, please ask a doctor.';
    pendingBubble.textContent = answer;
    followupHistory.push({ role: 'user', text: question });
    followupHistory.push({ role: 'assistant', text: answer });
  } catch (err) {
    pendingBubble.textContent = err.message || 'Not verified, please ask a doctor.';
  } finally {
    followupSendBtn.disabled = false;
    followupInput.focus();
  }
}

followupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  sendFollowupQuestion(followupInput.value);
});

suggestedQuestions.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip-btn');
  if (!btn) return;
  const q = btn.getAttribute('data-question') || btn.textContent;
  sendFollowupQuestion(q);
});
