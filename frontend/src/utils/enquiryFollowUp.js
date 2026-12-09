export const FOLLOW_UP_LANG_STORAGE_KEY = 'lbsti_followup_lang';
export const FOLLOW_UP_LANG_EVENT = 'lbsti:followup-lang-change';

const COURSE_SYLLABUS_RULES = [
  {
    key: 'java',
    label: 'Java Full Stack',
    url: 'https://lbstimn.com/courses/java-full-stack/',
    pattern: /\bjava(?:\s+(?:full\s*stack|core|advance|j2ee))?\b/i
  },
  {
    key: 'python',
    label: 'Python & Data Science',
    url: 'https://lbstimn.com/courses/python-data-science/',
    pattern: /\b(?:python(?:\s+(?:full\s*stack|programming))?|data\s*science)\b/i
  },
  {
    key: 'mern',
    label: 'Full Stack / MERN',
    url: 'https://lbstimn.com/courses/mern-stack-development/',
    pattern: /\b(?:full\s*stack|mern(?:\s*stack)?)\b/i
  },
  {
    key: 'digital-marketing',
    label: 'Digital Marketing',
    url: 'https://lbstimn.com/courses/digital-performance-marketing/',
    pattern: /\b(?:digital\s*(?:performance\s*)?marketing|ddm)\b/i
  },
  {
    key: 'ui-ux',
    label: 'UI/UX & Graphic Design',
    url: 'https://lbstimn.com/courses/ui-ux-graphic-design/',
    pattern: /(?:ui\s*\/\s*ux|\bui\s+ux\b|\bgraphic(?:\s*design(?:ing)?)?\b|\bdgd\b)/i
  },
  {
    key: 'english-speaking',
    label: 'English Speaking',
    url: 'https://lbstimn.com/courses/english-speaking/',
    pattern: /\b(?:english\s*speaking(?:\s*course)?|spoken\s*english|esc)\b/i
  },
  {
    key: 'tally',
    label: 'Tally Prime & GST',
    url: 'https://lbstimn.com/courses/tally-prime-gst/',
    pattern: /\btally(?:\s*(?:prime|9\.0|with\s*gst|gst))?\b/i
  },
  {
    key: 'adca',
    label: 'ADCA',
    url: 'https://lbstimn.com/courses/adca/',
    pattern: /\badca\b/i
  },
  {
    key: 'dit',
    label: 'DIT',
    url: 'https://lbstimn.com/courses/dit/',
    pattern: /\bdit\b/i
  },
  {
    key: 'cco',
    label: 'CCO',
    url: 'https://lbstimn.com/courses/cco/',
    pattern: /\bcco\b/i
  },
  {
    key: 'dafa',
    label: 'DAFA',
    url: 'https://lbstimn.com/courses/dafa/',
    pattern: /\bdafa\b/i
  },
  {
    key: 'dada',
    label: 'DADA',
    url: 'https://lbstimn.com/courses/dada/',
    pattern: /\bdada\b/i
  },
  {
    key: 'dabc',
    label: 'DABC',
    url: 'https://lbstimn.com/courses/dabc/',
    pattern: /\bdabc\b/i
  }
];

export function normalizeFollowUpLang(lang) {
  return String(lang || '').toLowerCase() === 'hi' ? 'hi' : 'en';
}

export function getFollowUpLang() {
  try {
    return normalizeFollowUpLang(localStorage.getItem(FOLLOW_UP_LANG_STORAGE_KEY));
  } catch (e) {
    return 'en';
  }
}

export function setFollowUpLang(lang) {
  const normalized = normalizeFollowUpLang(lang);
  try {
    localStorage.setItem(FOLLOW_UP_LANG_STORAGE_KEY, normalized);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(FOLLOW_UP_LANG_EVENT, { detail: normalized }));
    }
  } catch (e) {}
  return normalized;
}

export function cleanCourseName(rawCourse) {
  if (!rawCourse) return '';
  return String(rawCourse)
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchCourseRules(text) {
  if (!text) return [];
  const str = String(text);
  const matches = [];
  const seen = new Set();
  for (const rule of COURSE_SYLLABUS_RULES) {
    if (rule.pattern.test(str) && !seen.has(rule.key)) {
      seen.add(rule.key);
      matches.push(rule);
    }
  }
  return matches;
}

export function getCourseSyllabusUrl(courseName, extraText = '') {
  const cleanedPrimary = cleanCourseName(courseName);
  const primaryMatch = matchCourseRules(cleanedPrimary)[0];
  if (primaryMatch) return primaryMatch.url;

  const extraMatch = matchCourseRules(extraText)[0];
  if (extraMatch && !cleanedPrimary) return extraMatch.url;

  if (cleanedPrimary) {
    return `https://lbstimn.com/courses/?q=${encodeURIComponent(cleanedPrimary)}`;
  }
  if (extraMatch) return extraMatch.url;
  return 'https://lbstimn.com/courses/';
}

export function getFirstName(fullName) {
  const cleaned = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return cleaned.split(' ')[0];
}

export function getLatestRemarkText(enquiry = {}, remarksList = null) {
  const list = Array.isArray(remarksList)
    ? remarksList
    : (Array.isArray(enquiry?.remarks) ? enquiry.remarks : null);

  if (list && list.length > 0) {
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const item = list[i];
      const txt = typeof item === 'string' ? item : item?.text;
      if (txt && String(txt).trim()) {
        return String(txt).trim();
      }
    }
  }

  const directLatest = enquiry?.latestRemark || enquiry?.latest_remark;
  if (directLatest && String(directLatest).trim()) {
    return String(directLatest).trim();
  }

  if (enquiry?.notes && String(enquiry.notes).trim()) {
    return String(enquiry.notes).trim();
  }

  return '';
}

function extractCourseContext(enquiry = {}, remarkText = '') {
  const rawCourse = cleanCourseName(enquiry?.course);
  const notesText = String(enquiry?.notes || '').trim();
  const combinedContext = [remarkText, notesText].filter(Boolean).join(' ');

  const primaryMatches = matchCourseRules(rawCourse);
  const primaryKey = primaryMatches[0]?.key || null;
  const contextMatches = matchCourseRules(combinedContext);

  const extraCourses = contextMatches
    .filter((m) => m.key !== primaryKey && (!rawCourse || !rawCourse.toLowerCase().includes(m.label.toLowerCase())))
    .map((m) => m.label);

  let primaryDisplay = rawCourse;
  let syllabusUrl = '';

  if (rawCourse) {
    syllabusUrl = getCourseSyllabusUrl(rawCourse, combinedContext);
  } else if (contextMatches.length > 0) {
    primaryDisplay = contextMatches[0].label;
    syllabusUrl = contextMatches[0].url;
  } else {
    syllabusUrl = 'https://lbstimn.com/courses/';
  }

  const extraUnique = extraCourses.filter(
    (lbl) => lbl.toLowerCase() !== primaryDisplay.toLowerCase()
  );

  let coursePhrase = primaryDisplay;
  if (primaryDisplay && extraUnique.length > 0) {
    coursePhrase = `${primaryDisplay} (and ${extraUnique.slice(0, 2).join(', ')})`;
  }

  return {
    primaryDisplay,
    extraCourses: extraUnique,
    coursePhrase,
    syllabusUrl
  };
}

function hasClassIntent(text) {
  if (!text) return false;
  if (/\b(?:demo|trial|check)\b/i.test(text)) return true;
  if (!/\bclass(?:es)?\b/i.test(text)) return false;
  // Avoid matching school grade mentions like "12th class" unless demo/trial/check is also there
  const stripped = text.replace(/\b(?:[1-9]|1[0-2])(?:th|st|nd|rd)?\s+class\b/gi, '');
  return /\bclass(?:es)?\b/i.test(stripped);
}

function extractCallbackTimeline(text, lang) {
  const lower = String(text || '').toLowerCase();
  if (/\bexams?\b/.test(lower)) {
    return lang === 'hi' ? 'aapke exams ke baad' : 'after your exams';
  }
  if (/\bnext\s*week\b/.test(lower)) {
    return 'next week';
  }
  if (/\bnext\s*month\b|\bmonth\b/.test(lower)) {
    return 'next month';
  }
  if (/\btomorrow\b/.test(lower)) {
    return lang === 'hi' ? 'kal' : 'tomorrow';
  }
  if (/\bevening\b/.test(lower)) {
    return lang === 'hi' ? 'shaam ko' : 'this evening';
  }
  return lang === 'hi' ? 'jaise hamari baat hui thi' : 'as discussed';
}

function extractBatchPreference(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(?:weekend|sat(?:urday)?)\b/.test(lower)) return 'weekend/Saturday';
  if (/\bevening\b/.test(lower)) return 'evening';
  if (/\bmorning\b/.test(lower)) return 'morning';
  if (/\bafternoon\b/.test(lower)) return 'afternoon';
  return '';
}

export function detectFollowUpIntent(remarkText = '', status = '', notesText = '') {
  const primaryText = String(remarkText || '').trim();
  const fallbackText = String(notesText || '').trim();
  const textToInspect = primaryText || fallbackText;

  const inspect = (txt) => {
    if (!txt) return null;
    const isDemo = hasClassIntent(txt);
    const isFee = /\b(?:fees?|pric(?:e|ing)|discount|installments?|emis?)\b/i.test(txt);
    const isTiming = /\b(?:morning|evening|afternoon|batch(?:es)?|timings?|weekends?|sat(?:urday)?)\b/i.test(txt);
    const isStrongCallback = /\b(?:busy|later|callback|call\s*back|next\s*week|next\s*month)\b/i.test(txt)
      || /\bcall\b.*\b(?:after|later|tomorrow|week|month|exams?|evening|morning|afternoon)\b/i.test(txt)
      || /\bafter\s+(?:my\s+|his\s+|her\s+|their\s+)?exams?\b/i.test(txt);
    const isCallback = isStrongCallback || /\b(?:call|after|exams?|month)\b/i.test(txt);
    const isVisit = /\b(?:visit(?:ing)?|location|address|metro)\b/i.test(txt);

    if (isStrongCallback && !isVisit) {
      return 'callback';
    }
    if (isDemo) return 'demo';
    if (isFee) return 'fee';
    if (isVisit) return 'visit';
    if (isTiming) return 'timing';
    if (isCallback) return 'callback';
    return null;
  };

  const fromPrimary = inspect(textToInspect);
  if (fromPrimary) return fromPrimary;

  if (fallbackText && fallbackText !== textToInspect) {
    const fromNotes = inspect(fallbackText);
    if (fromNotes) return fromNotes;
  }

  const normStatus = String(status || '').trim().toLowerCase();
  if (normStatus === 'campus visit booked' || normStatus === 'visit booked') {
    return 'visit';
  }

  return 'general';
}

export function getEnquiryFollowUpDetails(enquiry = {}, options = {}) {
  const lang = normalizeFollowUpLang(options.lang ?? getFollowUpLang());
  const firstName = getFirstName(enquiry?.name);
  const latestRemark = options.latestRemark !== undefined
    ? String(options.latestRemark || '').trim()
    : getLatestRemarkText(enquiry, options.remarks);
  const notesText = String(enquiry?.notes || '').trim();
  const contextText = latestRemark || notesText;

  const { coursePhrase, syllabusUrl } = extractCourseContext(enquiry, latestRemark);
  const intent = detectFollowUpIntent(latestRemark, enquiry?.status, notesText);

  const greetingEn = firstName ? `Hi ${firstName},` : 'Hi there,';
  const greetingHi = firstName ? `Hi ${firstName},` : 'Hello,';
  const courseEn = coursePhrase ? `${coursePhrase} enquiry` : 'course enquiry';
  const courseHi = coursePhrase ? `${coursePhrase} enquiry` : 'course enquiry';

  let lines = [];

  if (lang === 'hi') {
    if (intent === 'demo') {
      lines = [
        `${greetingHi} kaise hain aap? Aapki ${courseHi} ke baare mein baat karni thi — aap Malviya Nagar campus par aakar ek free 1:1 lab demo session le sakte hain.`,
        `Apne hisaab se koi din aur time bata dijiye, hum aapka slot reserve kar denge.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else if (intent === 'fee') {
      lines = [
        `${greetingHi} aapki ${courseHi} ke silsile mein message kar rahe the. Hamare paas flexible installment options available hain aur current fee details bhi aapse share kar sakte hain.`,
        `Jab bhi free hon ek baar reply ya call kar lijiye, saari details clear bata denge.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else if (intent === 'timing') {
      const slotPref = extractBatchPreference(contextText);
      const slotHint = slotPref ? ` (${slotPref} slot ke liye)` : '';
      lines = [
        `${greetingHi} aapki ${courseHi} aur batch timing${slotHint} ke baare mein update dena tha. Hamare paas Mon–Fri 8 AM–8 PM aur Sat 9 AM–7 PM tak flexible batches chalte hain.`,
        `Aap bataiye kaunsa timing aapke schedule mein easily fit baithega?`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else if (intent === 'callback') {
      const timeline = extractCallbackTimeline(contextText, 'hi');
      lines = [
        `${greetingHi} umeed hai aap theek honge! Aapki ${courseHi} ko lekar ek chhota sa check-in tha (${timeline}).`,
        `Koi jaldi nahi hai, jab bhi aap free hon toh ek message kar dijiyega.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else if (intent === 'visit') {
      lines = [
        `${greetingHi} aapki ${courseHi} ke liye aap kabhi bhi campus visit kar sakte hain — hamara address hai Nil-25 A, Malviya Nagar (Near Shani Mandir, Malviya Nagar Metro se bas kuch minute door).`,
        `Aane se pehle ek chhota sa message daal dijiyega taaki counselor aapke liye ready rahein.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else {
      const convoPart = contextText
        ? `aapki ${courseHi} aur hamari pichhli baat ke baare mein follow up kar rahe the`
        : `aapki ${courseHi} ke baare mein follow up kar rahe the`;
      lines = [
        `${greetingHi} kaise hain aap? Hum ${convoPart} — batch timings, fees ya demo class ko lekar koi bhi sawaal ho toh zaroor poochiye.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    }
  } else {
    if (intent === 'demo') {
      lines = [
        `${greetingEn} hope you're doing well! Following up on your ${courseEn} — we'd love to invite you for a free 1:1 lab demo session at our Malviya Nagar campus.`,
        `Let us know a day that works for you and we'll reserve a slot.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else if (intent === 'fee') {
      lines = [
        `${greetingEn} checking in regarding your ${courseEn}. We offer flexible installment options and would be happy to walk you through the current fee details.`,
        `Feel free to reply here whenever it's convenient to connect.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else if (intent === 'timing') {
      const slotPref = extractBatchPreference(contextText);
      const slotHint = slotPref ? ` for ${slotPref} slots` : '';
      lines = [
        `${greetingEn} following up on your ${courseEn} and preferred batch timings${slotHint}. We run flexible daytime batches (Mon–Fri 8 AM–8 PM, Sat 9 AM–7 PM).`,
        `Let us know which slot fits your schedule best!`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else if (intent === 'callback') {
      const timeline = extractCallbackTimeline(contextText, 'en');
      lines = [
        `${greetingEn} just a quick, no-pressure check-in on your ${courseEn} (${timeline}).`,
        `Whenever you're free to chat or need any details, just drop a quick reply here.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else if (intent === 'visit') {
      lines = [
        `${greetingEn} looking forward to helping you with your ${courseEn}! You can drop by our campus at Nil-25 A, Malviya Nagar (Near Shani Mandir, minutes from Malviya Nagar Metro).`,
        `Just message before coming so we can keep a counselor ready for you.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    } else {
      const convoPart = contextText
        ? `your ${courseEn} and our recent conversation`
        : `your ${courseEn}`;
      lines = [
        `${greetingEn} hope you're doing well! Just following up on ${convoPart} — happy to help with batch timings, fee details, or a quick campus walkthrough.`,
        `Syllabus: ${syllabusUrl}`,
        `- Lal Bahadur Shastri Training Institute, Malviya Nagar`
      ];
    }
  }

  return {
    text: lines.join('\n'),
    intent,
    syllabusUrl,
    coursePhrase: coursePhrase || '',
    latestRemark: contextText,
    lang
  };
}

export function buildEnquiryFollowUpMessage(enquiry = {}, options = {}) {
  return getEnquiryFollowUpDetails(enquiry, options).text;
}
