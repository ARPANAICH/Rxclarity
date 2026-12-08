require('dotenv').config();
const express = require('express');
const multer = require('multer');
const path = require('path');
const { GoogleGenAI, Type } = require('@google/genai');

const app = express();
const PORT = process.env.PORT || 3000;

// Store uploaded files in memory temporarily (not saved to disk)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB max
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// Tell Gemini the exact JSON shape we want back
const responseSchema = {
  type: Type.OBJECT,
  properties: {
    urgencyLevel: {
      type: Type.STRING,
      description: 'One of: HIGH, MODERATE, LOW, NEEDS_VERIFICATION',
    },
    urgencyLabel: {
      type: Type.STRING,
      description:
        'Big clear headline in words, e.g. "HIGH URGENCY — Seek Medical Review Immediately"',
    },
    urgencyReason: {
      type: Type.STRING,
      description: 'Short, plain-English explanation of why this urgency level was chosen.',
    },
    summary: {
      type: Type.STRING,
      description: 'A 2-3 sentence plain-language summary of what was found.',
    },
    medicines: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: 'Medicine name, or "Not verified" if unreadable.',
          },
          dose: {
            type: Type.STRING,
            description: 'Dose (e.g. "5 mg"), or "Not verified" if missing or unclear.',
          },
          schedule: {
            type: Type.STRING,
            description: 'How often to take it, or "Not verified" if unclear.',
          },
          status: {
            type: Type.STRING,
            description: '"Verified" if clearly readable, or "Not verified" if unsure.',
          },
          notes: {
            type: Type.STRING,
            description: 'Extra instructions or reason something could not be verified.',
          },
        },
        required: ['name', 'dose', 'schedule', 'status', 'notes'],
      },
    },
    interactions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          medicines: {
            type: Type.STRING,
            description: 'Names of the medicines that clash, e.g. "Warfarin + Ibuprofen".',
          },
          severity: {
            type: Type.STRING,
            description: 'e.g. "DANGEROUS", "MODERATE", or "NOT VERIFIED"',
          },
          reason: {
            type: Type.STRING,
            description: 'Simple explanation of why taking them together or for this patient is risky.',
          },
          whyDecision: {
            type: Type.STRING,
            description:
              'A "Why this decision" line in simple words explaining the reasoning using the patient info (or "Not verified" if unsure).',
          },
        },
        required: ['medicines', 'severity', 'reason', 'whyDecision'],
      },
    },
    unverifiedItems: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'List of anything blurry, missing, or uncertain that needs human checking.',
    },
    actions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        '3 to 5 simple, ranked next actions ordered from most urgent to least urgent, written in plain words a non-doctor can understand.',
    },
  },
  required: [
    'urgencyLevel',
    'urgencyLabel',
    'urgencyReason',
    'summary',
    'actions',
    'medicines',
    'interactions',
    'unverifiedItems',
  ],
};

const SYSTEM_INSTRUCTION = `You are a careful medical-summary assistant for patients and caregivers.
Your job is to read messy real-world inputs (handwritten prescription photos, voice notes, or pasted text) and optional "About the patient" details, and turn them into a clean, checked summary.

STRICT SAFETY RULES:
1. NEVER make up or guess medical facts. If handwriting is blurry, a medicine name is ambiguous, or a dose/schedule is missing, write "Not verified" in that field and set status to "Not verified".
2. Check all identified medicines for dangerous interactions (for example: Warfarin + Ibuprofen increases the risk of serious bleeding; Warfarin + Aspirin increases bleeding risk; duplicate drugs in the same class).
3. USE "About the patient" INFO (if provided) TO ADJUST WARNINGS & URGENCY:
   - Existing conditions (such as kidney disease, diabetes, heart disease, asthma): escalate urgency and add a warning if a medicine is risky for that condition (for example, Ibuprofen is a caution for everyone, but HIGH urgency for someone with kidney disease or on a blood thinner; NSAIDs can worsen asthma in sensitive patients).
   - Allergies: flag ANY medicine that matches or is in the same class as a listed allergy (for example, Penicillin allergy + Amoxicillin) as HIGH urgency.
   - Age: flag medicines that need extra care for children (under 18) or elderly patients (65+), such as NSAIDs/blood thinners in elderly patients or unverified pediatric doses.
   - Pregnancy: if pregnant is "yes", flag medicines that may be unsafe or need doctor approval in pregnancy (such as Warfarin or Ibuprofen).
4. For EVERY warning in "interactions", include "whyDecision" in simple, everyday words explaining the reasoning using the patient's info (or "Not verified" if uncertain).
5. Choose the urgencyLevel carefully:
   - "HIGH": Dangerous drug interaction, allergy match, high-risk condition clash (e.g. Ibuprofen + kidney disease or blood thinner), pregnancy risk, overdose risk, or emergency warning signs.
   - "NEEDS_VERIFICATION": One or more medicines or doses could not be read clearly ("Not verified").
   - "MODERATE": Clear medicines, but has side-effect precautions, age cautions, or needs routine pharmacist/doctor confirmation.
   - "LOW": Everything is clearly readable and no dangerous interactions or patient-specific risks were found.
6. Always write urgencyLabel in clear words (never rely on colors alone), such as:
   - "HIGH URGENCY — Dangerous Interaction or Patient Risk Detected"
   - "NEEDS VERIFICATION — Unclear Details Must Be Checked"
   - "MODERATE URGENCY — Review Precautions With a Pharmacist"
   - "LOW URGENCY — Clear Summary, Confirm With Your Doctor"
7. Provide "actions": 3 to 5 simple, ranked next steps ordered from most urgent first (for example: "Do not take Ibuprofen with Warfarin. Call the doctor today.", "Ask your pharmacist to confirm the unclear Amoxicillin dose before taking it."). Use plain words a non-doctor can understand.
8. Keep all explanations simple enough for a non-medical person to understand.`;

// Sample response for the "Try an example" button (adapts to any entered patient info)
function buildDemoResult(patientInfo) {
  const interactions = [
    {
      medicines: 'Warfarin + Ibuprofen',
      severity: 'DANGEROUS',
      reason:
        'Warfarin thins your blood, and Ibuprofen can irritate the stomach lining and also affect clotting. Taking both together sharply increases the risk of serious internal or stomach bleeding.',
      whyDecision:
        'Flagged as HIGH urgency because Warfarin (a blood thinner) and Ibuprofen (an NSAID) are both in this prescription.',
    },
  ];

  const conditions = Array.isArray(patientInfo?.conditions) ? patientInfo.conditions : [];
  const allergiesText = (patientInfo?.allergies || '').toLowerCase();
  const ageNum = patientInfo?.age !== '' && patientInfo?.age != null ? Number(patientInfo.age) : null;
  const pregnant = (patientInfo?.pregnant || '').toLowerCase();

  if (conditions.some((c) => c.toLowerCase().includes('kidney'))) {
    interactions.push({
      medicines: 'Ibuprofen (Kidney disease)',
      severity: 'HIGH',
      reason: 'Ibuprofen can reduce blood flow to the kidneys and worsen kidney function.',
      whyDecision:
        'Marked HIGH urgency because you listed Kidney disease, and NSAIDs like Ibuprofen can stress the kidneys.',
    });
  }

  if (allergiesText.includes('penicillin') || allergiesText.includes('amoxicillin')) {
    interactions.push({
      medicines: 'Amoxicillin (Allergy alert)',
      severity: 'HIGH',
      reason: 'Amoxicillin is a penicillin-type antibiotic and may trigger an allergic reaction.',
      whyDecision: `Flagged because you listed "${patientInfo.allergies}" under allergies, and Amoxicillin belongs to the penicillin family.`,
    });
  }

  if (pregnant === 'yes') {
    interactions.push({
      medicines: 'Warfarin + Ibuprofen (Pregnancy)',
      severity: 'HIGH',
      reason: 'Both Warfarin and Ibuprofen can pose serious risks during pregnancy.',
      whyDecision:
        'Flagged as HIGH urgency because Pregnancy is marked "Yes" and these medicines require immediate doctor review.',
    });
  }

  if (ageNum !== null && !Number.isNaN(ageNum)) {
    if (ageNum >= 65) {
      interactions.push({
        medicines: 'Warfarin + Ibuprofen (Elderly care)',
        severity: 'MODERATE',
        reason: 'Older adults have a higher risk of stomach bleeding and side effects from blood thinners and NSAIDs.',
        whyDecision: `Added extra care warning because patient age is ${ageNum} (65 or older).`,
      });
    } else if (ageNum < 18) {
      interactions.push({
        medicines: 'Amoxicillin + Ibuprofen (Child dosing care)',
        severity: 'MODERATE',
        reason: 'Children require weight-based dosing, and the Amoxicillin strength here is unclear.',
        whyDecision: `Added extra care warning because patient age is ${ageNum} (under 18) and dose verification is essential.`,
      });
    }
  }

  const actions = [
    'Do not take Ibuprofen with Warfarin. Call your doctor today about a safer pain option.',
  ];
  if (allergiesText.includes('penicillin') || allergiesText.includes('amoxicillin')) {
    actions.unshift(
      'Do not take Amoxicillin — it belongs to the penicillin family you listed under allergies. Ask your doctor for a different antibiotic.'
    );
  } else {
    actions.push(
      'Do not guess the Amoxicillin dose (marked "Not verified"). Ask your pharmacist to check the original prescription first.'
    );
  }
  if (conditions.some((c) => c.toLowerCase().includes('kidney'))) {
    actions.push(
      'Avoid Ibuprofen and other NSAID pain pills because of your kidney disease.'
    );
  }
  if (pregnant === 'yes') {
    actions.push(
      'Let your doctor know right away that you are pregnant before taking any of these medicines.'
    );
  }
  actions.push('Print this summary card and bring it with you when you speak to your doctor or pharmacist.');

  return {
    urgencyLevel: 'HIGH',
    urgencyLabel: 'HIGH URGENCY — Dangerous Interaction Detected',
    urgencyReason:
      'Warfarin and Ibuprofen were both found. Taking them together can cause dangerous bleeding.',
    summary:
      'This example prescription lists 3 medicines. Warfarin and Ibuprofen are dangerous together, and the Amoxicillin dose was smudged and marked "Not verified".',
    actions: actions.slice(0, 5),
    medicines: [
      {
        name: 'Warfarin',
        dose: '5 mg',
        schedule: 'Once daily in the evening',
        status: 'Verified',
        notes: 'Blood thinner. Avoid sudden changes in Vitamin K foods.',
      },
      {
        name: 'Ibuprofen',
        dose: '400 mg',
        schedule: 'Every 8 hours as needed for pain',
        status: 'Verified',
        notes: 'NSAID pain reliever — clashes with Warfarin.',
      },
      {
        name: 'Amoxicillin',
        dose: 'Not verified',
        schedule: '3 times a day for 7 days',
        status: 'Not verified',
        notes: 'Handwriting on the milligram strength is smudged ("500mg" vs "250mg" unclear).',
      },
    ],
    interactions,
    unverifiedItems: [
      'Amoxicillin dose (mg) is smudged on the sample prescription — confirm with your pharmacist before taking.',
    ],
    isDemo: true,
  };
}

// Check server status and whether the API key is set
app.get('/api/health', (req, res) => {
  const key = process.env.GEMINI_API_KEY;
  const hasApiKey = Boolean(key && key !== 'your_gemini_api_key_here');
  res.json({ ok: true, hasApiKey });
});

// Main endpoint: receives photo, voice note, and/or pasted text
app.post(
  '/api/analyze',
  upload.fields([
    { name: 'photo', maxCount: 1 },
    { name: 'audio', maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      let patientInfo = null;
      if (req.body && req.body.patientInfo) {
        try {
          patientInfo = JSON.parse(req.body.patientInfo);
        } catch {
          patientInfo = null;
        }
      }

      // If user clicked "Try an example", return the built-in demo adapted to patient info
      if (req.body && req.body.demo === 'true') {
        return res.json(buildDemoResult(patientInfo));
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'your_gemini_api_key_here') {
        return res.status(400).json({
          error:
            'Missing Gemini API key. Copy .env.example to .env and add your GEMINI_API_KEY from Google AI Studio, or click "Try Sample Prescription" to test the layout.',
        });
      }

      const photoFile = req.files?.photo?.[0];
      const audioFile = req.files?.audio?.[0];
      const pastedText = (req.body?.text || '').trim();

      if (!photoFile && !audioFile && !pastedText) {
        return res.status(400).json({
          error: 'Please upload a prescription photo, upload a voice note, or paste some text first.',
        });
      }

      // Build the input parts to send to Gemini
      const contents = [
        'Combine and analyze ALL provided medical input(s) (prescription photo, voice note audio, and/or pasted text) into one unified summary. If the voice note or text adds extra medicines, symptoms, allergies, or clarifies a dose, include that in the medicines table, interaction checks, and summary. Mark anything uncertain as "Not verified".',
      ];

      if (patientInfo) {
        const parts = [];
        if (patientInfo.age !== '' && patientInfo.age != null) parts.push(`Age: ${patientInfo.age}`);
        if (patientInfo.pregnant) parts.push(`Pregnant: ${patientInfo.pregnant}`);
        if (patientInfo.allergies) parts.push(`Allergies: ${patientInfo.allergies}`);
        if (Array.isArray(patientInfo.conditions) && patientInfo.conditions.length > 0) {
          parts.push(`Existing conditions: ${patientInfo.conditions.join(', ')}`);
        }
        if (parts.length > 0) {
          contents.push(`About the patient (use this to adjust urgency, allergy/age/condition warnings, and "whyDecision"):\n${parts.join('\n')}`);
        }
      }

      if (pastedText) {
        contents.push(`Pasted text from user:\n"""\n${pastedText}\n"""`);
      }

      if (photoFile) {
        contents.push({
          inlineData: {
            mimeType: (photoFile.mimetype || 'image/jpeg').split(';')[0],
            data: photoFile.buffer.toString('base64'),
          },
        });
      }

      if (audioFile) {
        contents.push({
          inlineData: {
            mimeType: (audioFile.mimetype || 'audio/webm').split(';')[0],
            data: audioFile.buffer.toString('base64'),
          },
        });
      }

      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema,
          temperature: 0.1, // Low temperature to keep answers factual and consistent
        },
      });

      const parsed = JSON.parse(response.text);
      return res.json(parsed);
    } catch (err) {
      console.error('Error analyzing input:', err);
      return res.status(500).json({
        error: 'Something went wrong while talking to Gemini AI: ' + (err.message || 'Unknown error'),
      });
    }
  }
);

const FOLLOWUP_SYSTEM_INSTRUCTION = `You are a careful medical-summary assistant answering follow-up questions about an already-analyzed prescription.

STRICT RULES:
1. Base your answer ONLY on the prescription data and patient info provided in the JSON context (medicines, doses, schedules, interactions, unverifiedItems, urgencyReason, summary).
2. You MAY summarize or combine facts already present in the JSON (for example, if asked "What should I tell the doctor?", point out the detected interactions, high-urgency reasons, and any "Not verified" items from the JSON).
3. NEVER invent, guess, or bring in outside medical facts, new drug interactions, alternative medicines, diagnoses, or doses not present in the JSON.
4. If the question asks about something not covered in the JSON (like a medicine or condition not listed) or you are unsure, say: "Not verified, please ask a doctor."
5. Keep your answer short, clear, and easy for a patient or caregiver to understand.`;

function buildDemoFollowupReply(question, analysisData) {
  const q = (question || '').toLowerCase();
  if (q.includes('tell the doctor') || q.includes('doctor')) {
    return 'Tell your doctor that Warfarin (5 mg) and Ibuprofen (400 mg) are both listed together, which can cause dangerous bleeding, and ask them to confirm the smudged Amoxicillin dose (currently marked "Not verified").';
  }
  if (q.includes('risky') || q.includes('interaction') || q.includes('warfarin') || q.includes('ibuprofen')) {
    return analysisData.interactions?.[0]?.reason || 'Not verified, please ask a doctor.';
  }
  if (q.includes('not verified') || q.includes('unclear') || q.includes('unverified')) {
    return (
      'Unverified item: ' +
      (analysisData.unverifiedItems?.[0] || 'Not verified, please ask a doctor.')
    );
  }
  return 'Not verified, please ask a doctor.';
}

app.post('/api/followup', async (req, res) => {
  try {
    const { question, analysisData, history } = req.body || {};
    const trimmedQuestion = (question || '').trim();

    if (!trimmedQuestion) {
      return res.status(400).json({ error: 'Please enter a follow-up question.' });
    }
    if (!analysisData) {
      return res.status(400).json({ error: 'Please analyze a prescription first.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'your_gemini_api_key_here') {
      if (analysisData.isDemo) {
        return res.json({ answer: buildDemoFollowupReply(trimmedQuestion, analysisData) });
      }
      return res.status(400).json({
        error: 'Missing Gemini API key in .env.',
      });
    }

    const recentHistory = Array.isArray(history)
      ? history
          .slice(-6)
          .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`)
          .join('\n')
      : '';

    const prompt = [
      'Here is the ONLY prescription data you may use:',
      JSON.stringify(analysisData, null, 2),
      recentHistory ? `\nRecent conversation:\n${recentHistory}` : '',
      `\nUser question: ${trimmedQuestion}`,
    ]
      .filter(Boolean)
      .join('\n');

    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [prompt],
      config: {
        systemInstruction: FOLLOWUP_SYSTEM_INSTRUCTION,
        temperature: 0.1,
      },
    });

    return res.json({
      answer: (response.text || '').trim() || 'Not verified, please ask a doctor.',
    });
  } catch (err) {
    console.error('Error in follow-up chat:', err);
    return res.status(500).json({
      error: 'Could not answer follow-up question: ' + (err.message || 'Unknown error'),
    });
  }
});

app.listen(PORT, () => {
  console.log(`RxClarity server running at http://localhost:${PORT}`);
});
