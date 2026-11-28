const $ = (q) => document.querySelector(q);
const $$ = (q) => [...document.querySelectorAll(q)];
const LANGUAGES = [
  ["as-IN", "অসমীয়া", "Assamese"], ["bn-IN", "বাংলা", "Bengali"], ["brx-IN", "बर'", "Bodo"], ["doi-IN", "डोगरी", "Dogri"], ["gu-IN", "ગુજરાતી", "Gujarati"], ["hi-IN", "हिन्दी", "Hindi"], ["kn-IN", "ಕನ್ನಡ", "Kannada"], ["ks-IN", "کٲشُر", "Kashmiri"], ["kok-IN", "कोंकणी", "Konkani"], ["mai-IN", "मैथिली", "Maithili"], ["ml-IN", "മലയാളം", "Malayalam"], ["mni-IN", "মেইতেই", "Manipuri"], ["mr-IN", "मराठी", "Marathi"], ["ne-IN", "नेपाली", "Nepali"], ["or-IN", "ଓଡ଼ିଆ", "Odia"], ["pa-IN", "ਪੰਜਾਬੀ", "Punjabi"], ["sa-IN", "संस्कृतम्", "Sanskrit"], ["sat-IN", "ᱥᱟᱱᱛᱟᱲᱤ", "Santali"], ["sd-IN", "سنڌي", "Sindhi"], ["ta-IN", "தமிழ்", "Tamil"], ["te-IN", "తెలుగు", "Telugu"], ["ur-IN", "اردو", "Urdu"], ["en-IN", "English", "English"]
];
const actionInfo = {
  sale: ["Record a sale", "Tell me what happened, or type it below.", "e.g. Ravi bought tea for ₹40", "↗"],
  stock: ["Update stock", "Tell me what came in or what is running low.", "e.g. Add 12 bottles of sunflower oil", "▦"],
  credit: ["Customer udhaar", "Record a credit purchase or payment received.", "e.g. Meena paid ₹200 towards her udhaar", "♙"],
  supplier: ["Supplier payment", "Record a supplier bill or payment you made.", "e.g. Paid Ramesh Traders ₹2,000", "⇄"],
  expense: ["Shop expense", "Keep your shop costs in one place.", "e.g. Paid ₹350 for electricity", "₹"],
  summary: ["Daily summary", "Review today’s confirmed shop activity.", "e.g. How much did I sell today?", "◷"]
};
const actionType = { sale: "sale", stock: "stock", credit: "credit", supplier: "supplier_payment", expense: "expense", summary: "summary" };
let language = localStorage.getItem("dukaan-dost-voice-language") || "ta-IN";
let interfaceLanguage = localStorage.getItem("dukaan-dost-interface-language") || "en-IN";
let recognition = null;
let recognitionRun = null;
let recognitionTimeout = null;
let listenTarget = "main";
let currentAction = "sale";
let pendingClarification = false;
let savedEntries = readLocalEntries();
const appConfig = window.DUKAAN_CONFIG || {};
const hasSupabaseConfig = Boolean(appConfig.supabaseUrl && appConfig.supabaseAnonKey);
let supabaseClient = null;
let userSession = null;
let cloudEntries = [];

function readLocalEntries() {
  try { return JSON.parse(localStorage.getItem("dukaan-dost-entries") || "[]"); }
  catch { return []; }
}
function formatMoney(value) { return "₹" + Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 }); }
function parseAmount(text) {
  const patterns = [
    /(?:₹|rs\.?\s?|rupees?\s*)([\d,]+(?:\.\d{1,2})?)/i,
    /([\d,]+(?:\.\d{1,2})?)\s*(?:rupees?|rs\.?|ரூபாய்|ரூபா|రూపాయలు?|रुपये?|रुपए|টাকা|টাকা|રૂપિયા|ರೂಪಾಯಿ|रुपये|روپے|روپيا)/iu,
    /\b(?:for|at|worth|total|amount|bill(?: of)?|₹)\s*([\d,]+(?:\.\d{1,2})?)\b/i
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return Number(match[1].replaceAll(",", ""));
  }
  return 0;
}
function getEntries() { return userSession ? cloudEntries : savedEntries; }
function speak(message) {
  if (!window.speechSynthesis) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(message);
  utterance.lang = language;
  utterance.rate = .94;
  speechSynthesis.speak(utterance);
}
function toast(message) {
  const el = $("#toast"); el.textContent = message; el.classList.add("show");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove("show"), 2800);
}
function setAction(action) {
  currentAction = actionInfo[action] ? action : "sale";
  const [title, help, placeholder, icon] = actionInfo[currentAction];
  $("#modalTitle").textContent = title; $("#modalHelp").textContent = help;
  $("#entryInput").placeholder = placeholder; $("#modalIcon").textContent = icon;
}
function openModal(action) {
  setAction(action);
  pendingClarification = false;
  $("#entryInput").value = ""; $("#entryInput").readOnly = false;
  $("#reviewBox").hidden = true; $("#confirmButtons").hidden = true;
  $("#clarificationBox").hidden = true; $("#modalStatus").textContent = "";
  $("#reviewEntry").closest(".modal-buttons").hidden = false;
  $("#modalBackdrop").hidden = false;
  setTimeout(() => $("#entryInput").focus(), 80);
}
function closeModal() {
  $("#modalBackdrop").hidden = true;
  if (recognition) { if (recognitionRun) recognitionRun.cancelled = true; recognition.stop(); recognition = null; recognitionRun = null; }
  clearTimeout(recognitionTimeout); recognitionTimeout = null;
}
function makeReview() {
  const text = $("#entryInput").value.trim();
  if (!text) { $("#modalStatus").textContent = "Please say or type an update first."; return; }
  currentAction = detectIntent(text, currentAction);
  if (currentAction === "summary") { showSummary(); return; }
  setAction(currentAction);
  const amountRequired = ["sale", "credit", "supplier", "expense"].includes(currentAction);
  if (amountRequired && !parseAmount(text) && !pendingClarification) {
    pendingClarification = true;
    $("#clarificationBox").hidden = false;
    $("#clarificationQuestion").textContent = "What was the amount? Add it before you review and save.";
    $("#clarificationInput").value = "";
    $("#confirmButtons").hidden = true;
    $("#reviewBox").hidden = true;
    $("#reviewEntry").closest(".modal-buttons").hidden = true;
    $("#modalStatus").textContent = "I need the amount to record this accurately.";
    $("#clarificationInput").focus();
    return;
  }
  if (pendingClarification) {
    const answer = $("#clarificationInput").value.trim();
    if (!answer) { $("#modalStatus").textContent = "Enter an amount to continue."; return; }
    const clarifiedAmount = parseAmount(answer) || Number(answer.replace(/[^\d.]/g, ""));
    if (!clarifiedAmount) { $("#modalStatus").textContent = "Please enter a valid amount."; return; }
    $("#entryInput").value = `${text} (amount: ₹${clarifiedAmount})`;
    pendingClarification = false; $("#clarificationBox").hidden = true;
  }
  const finalText = $("#entryInput").value.trim();
  const details = inferDetails(finalText);
  const interpretedAction = inferAction(currentAction, finalText);
  const reviewLines = [
    `Type: ${actionLabel(interpretedAction)}`,
    details.amount ? `Amount: ${formatMoney(details.amount)}` : "",
    details.party ? `Person / supplier: ${details.party}` : "",
    details.item ? `Item: ${details.item}` : "",
    details.quantity ? `Quantity: ${details.quantity}` : "",
    `Heard: ${finalText}`
  ].filter(Boolean);
  $("#modalStatus").textContent = ""; $("#reviewText").textContent = reviewLines.join(" · ");
  $("#reviewBox").hidden = false; $("#confirmButtons").hidden = false;
  $("#reviewEntry").closest(".modal-buttons").hidden = true;
  speak(`I heard: ${finalText}. Is that correct?`);
}
function inferDetails(text) {
  const amount = parseAmount(text);
  const party = text.match(/(?:from|to|paid(?:\s+to)?|received from|customer|supplier|for|க்கு|கிட்ட|से|को|ને|નુ|కు|వద్ద|প্রতি|কাছে|سے|کو)\s+([\p{L}][\p{L}\s'-]{1,35})/iu)?.[1]?.trim() || null;
  const item = text.match(/(?:of|for|add|sold|bought|item|product|சரக்கு|பொருள்|விற்ற|வாங்கிய|की|का|के|को|వస్తువు|అమ్మిన|కొన్న|পণ্য|পণ্যটি|वस्तु|ચીજ|वस्तू)\s+([\p{L}][\p{L}\s'-]{1,35})/iu)?.[1]?.trim() || null;
  const quantity = text.match(/\b(\d+(?:\.\d+)?)\s*(kg|kgs|g|gram|grams|l|litre|litres|liter|liters|bottles?|packets?|pieces?|pcs?|boxes?|பாக்கெட்|கிலோ|கிராம்|லிட்டர்|குடுவை|కిలోలు?|గ్రాములు?|లీటర్లు?|पैकेट|किलो|ग्राम)\b/iu);
  return { amount, party, item, quantity: quantity ? quantity[0] : null };
}
const INTENT_PATTERNS = {
  summary: /(\b(summary|how much (?:did i )?sell|today'?s sales|sales today|show (?:me )?(?:today|my) (?:summary|sales)|total today)\b|இன்றைய (?:விற்பனை|சுருக்கம்)|இன்று எவ்வளவு|இன்றைய மொத்தம்|आज की (?:बिक्री|कमाई|रिपोर्ट)|आज कितना|ఈ రోజు (?:అమ్మకాలు|సారాంశం)|ఈరోజు ఎంత|আজকের (?:বিক্রি|হিসাব)|আজ কত)/iu,
  supplier: /(\b(supplier|wholesaler|vendor|distributor|supplier payment|paid supplier)\b|சப்ளையர்|விநியோகஸ்தர்|சரக்கு கொடுத்தவர்|సరఫరాదారు|హోల్‌సేల్|आपूर्तिकर्ता|थोक विक्रेता|সরবরাহকারী|પુરવઠાકાર|ಪೂರೈಕೆದಾರ|سپلائر)/iu,
  expense: /(\b(expense|spent|shop cost|electricity bill|rent|transport cost|shop bill)\b|செலவு|செலவானது|மின்சார கட்டணம்|வாடகை|दुकान का खर्च|बिजली बिल|किराया|ఖర్చు|కరెంటు బిల్లు|ఖర్చయింది|খরচ|বিদ্যুৎ বিল|খরচ হয়েছে|ખર્ચ|ખર્ચો|ಖರ್ಚು|خرچ|بجلی کا بل)/iu,
  stock: /(\b(stock|inventory|restock|low stock|running low|add (?:stock|\d+)|new delivery|received (?:stock|goods))\b|இருப்பு|ஸ்டாக்|தீர்ந்து|குறைந்து|சரக்கு வந்தது|சரக்கு சேர்க்க|స్టాక్|నిల్వ|తక్కువగా ఉంది|సరుకు వచ్చింది|स्टॉक|माल आया|कम पड़ रहा|মজুত|স্টক|পণ্য এসেছে|স্টক কম|જથ્થો|માલ આવ્યો|ಸಂಗ್ರಹ|ಸ್ಟಾಕ್)/iu,
  creditPayment: /(\b(paid back|paid towards|payment received|collected (?:the )?(?:money|payment|dues)|repaid|settled dues)\b|பணம் கட்டினார்|பணம் செலுத்தினார்|கடன் திருப்பி|பாக்கி கொடுத்தார்|भुगतान मिला|पैसे वापस|उधार चुकाया|బాకీ చెల్లించాడు|డబ్బు కట్టారు|చెల్లింపు వచ్చింది|বাকি দিল|টাকা পেলাম|ਬਕਾਇਆ ਦਿੱਤਾ)/iu,
  credit: /(\b(udhaar|credit|on account|customer due|customer owes|baki|baaki)\b|கடன்|உதார்|பாக்கி|உதாராக|उधार|बाकी|باقی|ادھار|బాకీ|అప్పు|বাকি|ઉધાર|બાકી|ಸಾಲ|ಉಧಾರ)/iu,
  sale: /(\b(sale|sold|sale of|customer bought|customer took|cash sale)\b|விற்பனை|விற்றேன்|விற்றார்|வாங்கினார்|அம்மின|అమ్మకం|అమ్మాను|అమ్మారు|కొన్నారు|বিক্রি|বেচলাম|বিক্রি হলো|વેચાણ|વેચ્યું|ಮಾರಾಟ|ಮಾರಿದೆ|فروخت)/iu
};
function detectIntent(text, fallback = "sale") {
  if (INTENT_PATTERNS.summary.test(text)) return "summary";
  if (INTENT_PATTERNS.supplier.test(text)) return "supplier";
  if (INTENT_PATTERNS.expense.test(text)) return "expense";
  if (INTENT_PATTERNS.stock.test(text)) return "stock";
  if (INTENT_PATTERNS.creditPayment.test(text)) return "credit";
  if (INTENT_PATTERNS.credit.test(text)) return "credit";
  if (INTENT_PATTERNS.sale.test(text)) return "sale";
  return fallback;
}
function inferAction(action, text) {
  if (action === "credit" && INTENT_PATTERNS.creditPayment.test(text)) return "credit_payment";
  if (action === "sale" && INTENT_PATTERNS.credit.test(text)) return "credit";
  return actionType[action];
}
async function saveEntry() {
  const transcript = $("#entryInput").value.trim();
  if (!transcript) return;
  const details = inferDetails(transcript);
  const entry = { action: inferAction(currentAction, transcript), transcript, amount: details.amount, details, created_at: new Date().toISOString() };
  $("#confirmEntry").disabled = true;
  if (userSession && supabaseClient) {
    $("#modalStatus").textContent = "Saving securely to your shop…";
    const { error } = await supabaseClient.from("shop_entries").insert({ user_id: userSession.user.id, action: entry.action, transcript, amount: entry.amount, details });
    if (error) { $("#modalStatus").textContent = "Couldn’t save this entry. Check your database setup and try again."; $("#confirmEntry").disabled = false; return; }
    await loadCloudEntries();
  } else {
    savedEntries.unshift(entry);
    localStorage.setItem("dukaan-dost-entries", JSON.stringify(savedEntries));
  }
  $("#confirmEntry").disabled = false;
  closeModal(); renderDashboard(); toast(userSession ? "Saved securely to your shop." : "Saved to this device’s demo shop.");
}
function beginListen(target = "main") {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    const msg = "This browser doesn’t support voice recognition here. Try the latest Chrome on a computer or Android, or type your update.";
    if (target === "modal") $("#modalStatus").textContent = msg; else toast(msg);
    return;
  }
  if (!window.isSecureContext) {
    const msg = "Voice needs a secure website connection. Open Dukaan Dost using its https:// link, or type your update.";
    if (target === "modal") $("#modalStatus").textContent = msg; else toast(msg);
    return;
  }
  if (recognition) { if (recognitionRun) recognitionRun.cancelled = true; recognition.stop(); recognition = null; }
  clearTimeout(recognitionTimeout);
  listenTarget = target;
  const activeRecognition = new SpeechRecognition();
  const run = { cancelled: false, heardSpeech: false, error: "", deadline: Date.now() + 15000 };
  recognitionRun = run; recognition = activeRecognition;
  activeRecognition.lang = language; activeRecognition.interimResults = true; activeRecognition.continuous = true;
  if (target === "main") { $("#micButton").classList.add("listening"); $("#micLabel").textContent = "I’m listening…"; $("#transcript").textContent = "Speak now — I’ll listen for 15 seconds."; }
  else { $("#modalSpeak").textContent = "● Listening…"; $("#modalStatus").textContent = "I’m listening. Go ahead."; }
  recognitionTimeout = setTimeout(() => { if (recognitionRun === run && !run.heardSpeech && recognition === activeRecognition) { run.deadline = 0; activeRecognition.stop(); } }, 15000);
  activeRecognition.onresult = (event) => {
    let words = ""; for (let i = event.resultIndex; i < event.results.length; i++) words += event.results[i][0].transcript;
    if (words.trim()) run.heardSpeech = true;
    if (listenTarget === "main") $("#transcript").textContent = words; else $("#entryInput").value = words;
    if (event.results[event.results.length - 1].isFinal) {
      if (listenTarget === "main") {
        const action = detectIntent(words, "sale");
        if (action === "summary") showSummary();
        else { openModal(action); $("#entryInput").value = words; }
      }
      else { $("#modalStatus").textContent = "Got it. Review the words before saving."; }
    }
  };
  activeRecognition.onerror = (event) => {
    if (event.error === "no-speech") {
      if (target === "main") $("#transcript").textContent = "Still listening — speak now, close to your microphone.";
      else $("#modalStatus").textContent = "Still listening — go ahead and speak.";
      return;
    }
    const messages = {
      "not-allowed": "Microphone access is blocked. In your browser’s site settings, allow Microphone for this website, then reload.",
      "service-not-allowed": "This browser isn’t allowing voice recognition. Try the latest Chrome with an internet connection, or type your update.",
      "audio-capture": "No microphone was found. Connect or select a microphone, then try again.",
      "network": "Voice recognition needs an internet connection in this browser. Check your connection and try again.",
      "language-not-supported": "This browser may not support the selected voice language. Choose another voice language or type your update.",
      "aborted": "Voice input stopped. Tap the mic to try again."
    };
    const msg = messages[event.error] || "I couldn’t hear that clearly. Check microphone permission, then try again or type your update.";
    run.error = msg;
    if (target === "main") $("#transcript").textContent = msg; else $("#modalStatus").textContent = msg;
  };
  activeRecognition.onend = () => {
    if (!run.heardSpeech && !run.error && !run.cancelled && Date.now() < run.deadline) {
      if (target === "main") $("#transcript").textContent = "Still listening — speak now, close to your microphone.";
      else $("#modalStatus").textContent = "Still listening — go ahead and speak.";
      try { activeRecognition.start(); return; } catch { run.error = "I couldn’t restart voice input. Tap the mic and try again."; }
    }
    clearTimeout(recognitionTimeout); recognitionTimeout = null;
    $("#micButton").classList.remove("listening"); $("#micLabel").textContent = "Tap to talk to Dost"; $("#modalSpeak").textContent = "🎙 Speak";
    if (!run.heardSpeech && !run.error && !run.cancelled) {
      const msg = "I didn’t hear speech. Tap the mic and speak close to it, or type your update.";
      if (target === "main") $("#transcript").textContent = msg; else $("#modalStatus").textContent = msg;
    }
    if (recognition === activeRecognition) recognition = null;
    if (recognitionRun === run) recognitionRun = null;
  };
  try { activeRecognition.start(); }
  catch { const msg = "I couldn’t start the microphone. Allow microphone access in your browser’s site settings, then reload."; run.error = msg; clearTimeout(recognitionTimeout); recognitionTimeout = null; recognition = null; recognitionRun = null; if (target === "main") { $("#transcript").textContent = msg; toast(msg); } else $("#modalStatus").textContent = msg; }
}
function localizeNumber(value) { return Number(value || 0).toLocaleString("en-IN"); }
function isToday(date) { return new Date(date).toDateString() === new Date().toDateString(); }
function renderDashboard() {
  const entries = getEntries();
  const today = entries.filter(row => isToday(row.created_at || row.createdAt));
  const sum = (rows, action) => rows.filter(row => row.action === action).reduce((total, row) => total + Number(row.amount || 0), 0);
  const salesRows = today.filter(row => row.action === "sale" || row.action === "credit");
  const sales = salesRows.reduce((total, row) => total + Number(row.amount || 0), 0);
  const creditBalance = Math.max(0, sum(entries, "credit") - sum(entries, "credit_payment"));
  const payments = sum(today, "credit_payment");
  const suppliers = sum(today, "supplier_payment");
  const expenses = sum(today, "expense");
  $("#salesTotal").textContent = formatMoney(sales);
  $("#salesCount").textContent = `${salesRows.length} ${salesRows.length === 1 ? "sale" : "sales"} today`;
  $("#creditOutstanding").textContent = formatMoney(creditBalance);
  $("#collectedTotal").textContent = formatMoney(payments);
  $("#paymentCount").textContent = `${today.filter(row => row.action === "credit_payment").length} payments today`;
  $("#supplierTotal").textContent = formatMoney(suppliers);
  $("#supplierCount").textContent = `${today.filter(row => row.action === "supplier_payment").length} payments today`;
  $("#expenseTotal").textContent = formatMoney(expenses);
  $("#expenseCount").textContent = `${today.filter(row => row.action === "expense").length} expenses today`;
  $("#todayDate").innerHTML = `<span>▦</span> ${new Date().toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} <b>Today</b>`;

  const list = $("#recordsList");
  if (list) {
    const recent = entries.slice(0, 8);
    $("#activityCount").textContent = `${entries.length} ${entries.length === 1 ? "entry" : "entries"}`;
    list.innerHTML = recent.length ? recent.map(row => `<article class="record-row"><span class="record-type">${escapeHTML(actionLabel(row.action))}</span><span class="record-transcript">${escapeHTML(row.transcript || "")}</span><strong>${formatMoney(row.amount)}</strong><time>${new Date(row.created_at || row.createdAt).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</time></article>`).join("") : '<p class="empty-records">Your confirmed updates will appear here.</p>';
  }
  const stockItems = $("#stockItems");
  if (stockItems) {
    const stockRows = entries.filter(row => row.action === "stock").slice(0, 4);
    stockItems.innerHTML = stockRows.length ? stockRows.map(row => `<div class="stock-update"><span class="stock-dot">▦</span><span>${escapeHTML(row.transcript || "Stock updated")}</span><time>${new Date(row.created_at || row.createdAt).toLocaleDateString([], { day: "numeric", month: "short" })}</time></div>`).join("") : '<p class="empty-records">Stock updates you confirm will appear here.</p>';
  }
  const chart = $("#salesChart");
  if (chart) {
    const days = Array.from({ length: 7 }, (_, index) => { const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - (6 - index)); return day; });
    const values = days.map(day => entries.filter(row => {
      const stamp = new Date(row.created_at || row.createdAt);
      return (row.action === "sale" || row.action === "credit") && stamp.toDateString() === day.toDateString();
    }).reduce((total, row) => total + Number(row.amount || 0), 0));
    const max = Math.max(...values, 1);
    chart.innerHTML = days.map((day, index) => `<div class="sales-bar-column" title="${escapeHTML(day.toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" }))}: ${formatMoney(values[index])}"><div class="sales-bar-value">${values[index] ? formatMoney(values[index]) : ""}</div><div class="sales-bar-track"><i style="height:${values[index] ? Math.max(8, values[index] / max * 100) : 3}%"></i></div><span>${day.toLocaleDateString([], { weekday: "short" })}</span></div>`).join("");
  }
}
function actionLabel(action) { return ({ sale: "Sale", stock: "Stock", credit: "Udhaar", credit_payment: "Payment received", supplier_payment: "Supplier payment", expense: "Expense", summary: "Summary" })[action] || "Shop update"; }
function escapeHTML(value) { return String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]); }
function showSummary() {
  const entries = getEntries().filter(row => isToday(row.created_at || row.createdAt));
  const total = (type) => entries.filter(row => row.action === type).reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const salesAndCredit = total("sale") + total("credit");
  const summary = `Today: ${entries.length} confirmed updates. Sales, including udhaar ${formatMoney(salesAndCredit)}; customer payments received ${formatMoney(total("credit_payment"))}; supplier payments ${formatMoney(total("supplier_payment"))}; expenses ${formatMoney(total("expense"))}.`;
  openModal("summary"); $("#entryInput").value = summary; $("#entryInput").readOnly = true;
  $("#modalHelp").textContent = "Based on the records saved for today.";
  $("#reviewEntry").closest(".modal-buttons").hidden = true; $("#reviewBox").hidden = false;
  $("#reviewText").textContent = summary; $("#confirmButtons").hidden = true; speak(summary);
}
function fillLanguageSelect(select, selected) {
  for (const [code, native, english] of LANGUAGES) { const option = document.createElement("option"); option.value = code; option.textContent = `${native} · ${english}`; select.append(option); }
  select.value = selected;
}
const languageSelect = $("#languageSelect"); fillLanguageSelect(languageSelect, LANGUAGES.some(([code]) => code === language) ? language : "ta-IN");
language = languageSelect.value;
function updateVoiceHint() {
  const selected = LANGUAGES.find(([code]) => code === language);
  $("#micSub").textContent = `Speak in ${selected[2]} · change Voice above if needed`;
}
updateVoiceHint();
languageSelect.addEventListener("change", () => {
  language = languageSelect.value; localStorage.setItem("dukaan-dost-voice-language", language);
  const selected = LANGUAGES.find(([code]) => code === language);
  updateVoiceHint();
  toast(`Voice language set to ${selected[2]}. Browser speech support varies.`);
});

// Interface language is saved separately from voice recognition and speech output.
// Core navigation labels are translated; other copy remains in English where a reviewed translation is not available.
const UI_TRANSLATIONS = {
  "hi-IN": { "Overview":"अवलोकन", "Sales & udhaar":"बिक्री और उधार", "My stock":"मेरा स्टॉक", "Customers":"ग्राहक", "Quick actions":"त्वरित काम", "Record a sale":"बिक्री दर्ज करें", "Update stock":"स्टॉक अपडेट करें", "Customer udhaar":"ग्राहक उधार", "Daily summary":"दैनिक सारांश", "Supplier payment":"सप्लायर भुगतान", "Shop expense":"दुकान का खर्च", "Review entry":"एंट्री देखें", "Yes, save it":"हाँ, सेव करें", "Edit":"बदलें", "App":"ऐप", "Voice":"आवाज़" },
  "bn-IN": { "Overview":"সংক্ষিপ্ত বিবরণ", "Sales & udhaar":"বিক্রি ও বাকি", "My stock":"আমার স্টক", "Customers":"গ্রাহক", "Quick actions":"দ্রুত কাজ", "Record a sale":"বিক্রি লিখুন", "Update stock":"স্টক আপডেট করুন", "Customer udhaar":"গ্রাহকের বাকি", "Daily summary":"দৈনিক সারাংশ", "Supplier payment":"সরবরাহকারীকে পেমেন্ট", "Shop expense":"দোকানের খরচ", "Review entry":"এন্ট্রি দেখুন", "Yes, save it":"হ্যাঁ, সংরক্ষণ করুন", "Edit":"সম্পাদনা", "App":"অ্যাপ", "Voice":"ভয়েস" },
  "gu-IN": { "Overview":"ઝાંખી", "Sales & udhaar":"વેચાણ અને ઉધાર", "My stock":"મારો સ્ટોક", "Customers":"ગ્રાહકો", "Quick actions":"ઝડપી કામ", "Record a sale":"વેચાણ નોંધો", "Update stock":"સ્ટોક અપડેટ કરો", "Customer udhaar":"ગ્રાહક ઉધાર", "Daily summary":"દૈનિક સારાંશ", "Supplier payment":"સપ્લાયર ચુકવણી", "Shop expense":"દુકાન ખર્ચ", "Review entry":"નોંધ તપાસો", "Yes, save it":"હા, સાચવો", "Edit":"ફેરફાર", "App":"એપ", "Voice":"અવાજ" },
  "as-IN": { "Overview":"এক নজৰত", "Quick actions":"দ্ৰুত কাম", "Record a sale":"বিক্ৰী লিখক", "Update stock":"ষ্টক আপডেট কৰক", "Customer udhaar":"গ্ৰাহকৰ বাকী", "Daily summary":"দৈনিক সাৰাংশ", "Supplier payment":"যোগানকাৰীৰ পেমেণ্ট", "Shop expense":"দোকানৰ খৰচ", "App":"এপ", "Voice":"কণ্ঠ" },
  "brx-IN": { "Overview":"नायबिजाब", "Quick actions":"गोख्रों खाम", "Record a sale":"बेचाखौ लिर", "Update stock":"स्टक आपडेट खालाम", "Customer udhaar":"गाहाग्रि उधार", "Daily summary":"सानफ्रोम सारांश", "Supplier payment":"साप्लायार पेमेंट", "Shop expense":"दुकाननि खर्च", "App":"एप", "Voice":"राव" },
  "doi-IN": { "Overview":"सार", "Quick actions":"फटाफट कम्म", "Record a sale":"बिक्री दर्ज करो", "Update stock":"स्टॉक अपडेट करो", "Customer udhaar":"गाह्क दा उधार", "Daily summary":"रोजाना सारांश", "Supplier payment":"सप्लायर भुगतान", "Shop expense":"दुकान दा खर्च", "App":"ऐप", "Voice":"आवाज" },
  "ks-IN": { "Overview":"جائزٕ", "Quick actions":"جلدی کَم", "Record a sale":"فروخت درج کریو", "Update stock":"سٹاک اپڈیٹ کریو", "Customer udhaar":"گاہک ہُند اُدھار", "Daily summary":"روزانہ خلاصہ", "Supplier payment":"سپلائر ادائیگی", "Shop expense":"دکان خرچ", "App":"ایپ", "Voice":"آواز" },
  "kok-IN": { "Overview":"आढावो", "Quick actions":"वेगळीं कामां", "Record a sale":"विक्री नोंद", "Update stock":"स्टॉक अपडेट", "Customer udhaar":"गिऱ्हायकाचें उधार", "Daily summary":"दिसपट्टो सारांश", "Supplier payment":"पुरवणदाराक फारीक", "Shop expense":"दुकानाचो खर्च", "App":"अॅप", "Voice":"आवाज" },
  "mai-IN": { "Overview":"एक नजरि", "Quick actions":"झटपट काज", "Record a sale":"बिक्री लिखू", "Update stock":"स्टॉक अपडेट करू", "Customer udhaar":"ग्राहकक उधार", "Daily summary":"दैनिक सारांश", "Supplier payment":"सप्लायर भुगतान", "Shop expense":"दुकानक खर्च", "App":"ऐप", "Voice":"आवाज" },
  "ml-IN": { "Overview":"അവലോകനം", "Quick actions":"വേഗത്തിലുള്ള കാര്യങ്ങൾ", "Record a sale":"വിൽപ്പന രേഖപ്പെടുത്തുക", "Update stock":"സ്റ്റോക്ക് പുതുക്കുക", "Customer udhaar":"ഉപഭോക്തൃ കടം", "Daily summary":"ദൈനംദിന സംഗ്രഹം", "Supplier payment":"വിതരണക്കാരന് പണം", "Shop expense":"കടച്ചെലവ്", "App":"ആപ്പ്", "Voice":"ശബ്ദം" },
  "mni-IN": { "Overview":"ꯃꯔꯨꯑꯣꯏꯕ", "Quick actions":"ꯊꯨꯅꯥ ꯊꯕꯛ", "Record a sale":"ꯁꯦꯜ ꯂꯤꯔꯣ", "Update stock":"ꯏꯟꯚꯦꯟꯇꯔꯤ ꯑꯄꯗꯦꯠ", "Customer udhaar":"ꯀꯥꯔꯤꯒꯔꯒꯤ ꯎꯙꯥꯔ", "Daily summary":"ꯅꯨꯃꯤꯠ ꯁꯥꯔꯥꯡꯁ", "Supplier payment":"ꯁꯄ꯭ꯂꯥꯏꯌꯔ ꯄꯦꯃꯦꯟꯠ", "Shop expense":"ꯑꯄꯨꯟꯕ ꯆꯥꯡꯌꯦꯡ", "App":"ꯑꯦꯞ", "Voice":"ꯋꯥꯍꯩ" },
  "mr-IN": { "Overview":"आढावा", "Quick actions":"झटपट कामे", "Record a sale":"विक्री नोंदवा", "Update stock":"साठा बदला", "Customer udhaar":"ग्राहक उधारी", "Daily summary":"दैनिक सारांश", "Supplier payment":"पुरवठादाराला पेमेंट", "Shop expense":"दुकानाचा खर्च", "App":"अॅप", "Voice":"आवाज" },
  "ne-IN": { "Overview":"अवलोकन", "Quick actions":"छिटो काम", "Record a sale":"बिक्री लेख्नुहोस्", "Update stock":"मौज्दात अद्यावधिक", "Customer udhaar":"ग्राहकको उधारो", "Daily summary":"दैनिक सारांश", "Supplier payment":"आपूर्तिकर्ता भुक्तानी", "Shop expense":"पसल खर्च", "App":"एप", "Voice":"आवाज" },
  "or-IN": { "Overview":"ସମୀକ୍ଷା", "Quick actions":"ତୁରନ୍ତ କାମ", "Record a sale":"ବିକ୍ରି ଲେଖନ୍ତୁ", "Update stock":"ଷ୍ଟକ୍ ଅପଡେଟ୍", "Customer udhaar":"ଗ୍ରାହକ ବାକି", "Daily summary":"ଦୈନିକ ସାରାଂଶ", "Supplier payment":"ଯୋଗାଣକାରୀ ପେମେଣ୍ଟ", "Shop expense":"ଦୋକାନ ଖର୍ଚ୍ଚ", "App":"ଆପ୍", "Voice":"ସ୍ୱର" },
  "pa-IN": { "Overview":"ਝਲਕ", "Quick actions":"ਤੇਜ਼ ਕੰਮ", "Record a sale":"ਵਿਕਰੀ ਦਰਜ ਕਰੋ", "Update stock":"ਸਟਾਕ ਅਪਡੇਟ ਕਰੋ", "Customer udhaar":"ਗਾਹਕ ਉਧਾਰ", "Daily summary":"ਰੋਜ਼ਾਨਾ ਸਾਰ", "Supplier payment":"ਸਪਲਾਇਰ ਭੁਗਤਾਨ", "Shop expense":"ਦੁਕਾਨ ਦਾ ਖਰਚਾ", "App":"ਐਪ", "Voice":"ਆਵਾਜ਼" },
  "sa-IN": { "Overview":"सिंहावलोकनम्", "Quick actions":"शीघ्रकार्यम्", "Record a sale":"विक्रयं लिखतु", "Update stock":"सञ्चयं परिवर्तयतु", "Customer udhaar":"ग्राहकस्य ऋणम्", "Daily summary":"दैनिकसारांशः", "Supplier payment":"आपूर्तिकर्त्रे भुगतानम्", "Shop expense":"आपणव्ययः", "App":"अनुप्रयोगः", "Voice":"वाणी" },
  "sat-IN": { "Overview":"ᱧᱮᱞ ᱧᱮᱞ", "Quick actions":"ᱞᱟᱹᱜᱤᱫ ᱠᱟᱹᱢᱤ", "Record a sale":"ᱵᱤᱠᱨᱤ ᱚᱞ", "Update stock":"ᱥᱴᱚᱠ ᱵᱚᱫᱚᱞ", "Customer udhaar":"ᱜᱟᱦᱟᱠ ᱠᱷᱟᱹᱡᱤ", "Daily summary":"ᱢᱟᱦᱟ ᱥᱟᱨᱟᱢᱥ", "Supplier payment":"ᱥᱟᱯᱞᱟᱭᱟᱨ ᱯᱮᱢᱮᱱᱴ", "Shop expense":"ᱫᱩᱠᱟᱱ ᱠᱷᱚᱨᱚᱪ", "App":"ᱮᱯ", "Voice":"ᱟᱲᱟᱝ" },
  "sd-IN": { "Overview":"جائزو", "Quick actions":"تڪڙا ڪم", "Record a sale":"وڪرو درج ڪريو", "Update stock":"اسٽاڪ اپڊيٽ ڪريو", "Customer udhaar":"گراهڪ جو اوڌر", "Daily summary":"روزاني خلاصو", "Supplier payment":"سپلائر ادائيگي", "Shop expense":"دڪان جو خرچ", "App":"ايپ", "Voice":"آواز" },
  "ta-IN": { "Overview":"கண்ணோட்டம்", "Quick actions":"விரைவான செயல்கள்", "Record a sale":"விற்பனையைப் பதிவு செய்", "Update stock":"இருப்பை மாற்று", "Customer udhaar":"வாடிக்கையாளர் கடன்", "Daily summary":"தினசரி சுருக்கம்", "Supplier payment":"வழங்குநர் பணம்", "Shop expense":"கடைச் செலவு", "App":"செயலி", "Voice":"குரல்" },
  "te-IN": { "Overview":"సారాంశం", "Quick actions":"త్వరిత పనులు", "Record a sale":"అమ్మకాన్ని నమోదు చేయండి", "Update stock":"స్టాక్ మార్చండి", "Customer udhaar":"కస్టమర్ బాకీ", "Daily summary":"రోజువారీ సారాంశం", "Supplier payment":"సరఫరాదారు చెల్లింపు", "Shop expense":"దుకాణ ఖర్చు", "App":"యాప్", "Voice":"వాయిస్" },
  "ur-IN": { "Overview":"جائزہ", "Quick actions":"فوری کام", "Record a sale":"فروخت درج کریں", "Update stock":"اسٹاک اپ ڈیٹ کریں", "Customer udhaar":"گاہک کا ادھار", "Daily summary":"روزانہ خلاصہ", "Supplier payment":"سپلائر کی ادائیگی", "Shop expense":"دکان کا خرچ", "App":"ایپ", "Voice":"آواز" },
  "kn-IN": { "Overview":"ಅವಲೋಕನ", "Quick actions":"ತ್ವರಿತ ಕೆಲಸಗಳು", "Record a sale":"ಮಾರಾಟ ದಾಖಲಿಸಿ", "Update stock":"ಸ್ಟಾಕ್ ನವೀಕರಿಸಿ", "Customer udhaar":"ಗ್ರಾಹಕರ ಸಾಲ", "Daily summary":"ದೈನಂದಿನ ಸಾರಾಂಶ", "Supplier payment":"ಪೂರೈಕೆದಾರ ಪಾವತಿ", "Shop expense":"ಅಂಗಡಿ ಖರ್ಚು", "App":"ಆ್ಯಪ್", "Voice":"ಧ್ವನಿ" },
};
const rtlLanguages = new Set(["ur-IN", "ks-IN", "sd-IN"]);
const NAV_TRANSLATIONS = {
  "as-IN": ["অৱলোকন", "বিক্ৰী আৰু বাকী", "মোৰ ষ্টক", "গ্ৰাহক"], "bn-IN": ["সংক্ষিপ্ত বিবরণ", "বিক্রি ও বাকি", "আমার স্টক", "গ্রাহক"], "brx-IN": ["नायबिजाब", "बेचाखौ आरो उधार", "आंनि स्टक", "गाहाग्रि"], "doi-IN": ["सार", "बिक्री ते उधार", "मेरा स्टॉक", "गाह्क"], "gu-IN": ["ઝાંખી", "વેચાણ અને ઉધાર", "મારો સ્ટોક", "ગ્રાહકો"], "hi-IN": ["अवलोकन", "बिक्री और उधार", "मेरा स्टॉक", "ग्राहक"], "kn-IN": ["ಅವಲೋಕನ", "ಮಾರಾಟ ಮತ್ತು ಸಾಲ", "ನನ್ನ ಸ್ಟಾಕ್", "ಗ್ರಾಹಕರು"], "ks-IN": ["جائزٕ", "فروخت تہٕ اُدھار", "میون سٹاک", "گاہک"], "kok-IN": ["आढावो", "विक्री आनी उधार", "म्हजो स्टॉक", "गिऱ्हायक"], "mai-IN": ["अवलोकन", "बिक्री आ उधार", "हमर स्टॉक", "ग्राहक"], "ml-IN": ["അവലോകനം", "വിൽപ്പനയും കടവും", "എന്റെ സ്റ്റോക്ക്", "ഉപഭോക്താക്കൾ"], "mni-IN": ["ꯃꯔꯨꯑꯣꯏꯕ", "ꯁꯦꯜ ꯑꯃꯁꯨꯡ ꯎꯙꯥꯔ", "ꯑꯩꯒꯤ ꯏꯟꯚꯦꯟꯇꯔꯤ", "ꯀꯥꯔꯤꯒꯔ"], "mr-IN": ["आढावा", "विक्री आणि उधारी", "माझा साठा", "ग्राहक"], "ne-IN": ["अवलोकन", "बिक्री र उधारो", "मेरो मौज्दात", "ग्राहक"], "or-IN": ["ସମୀକ୍ଷା", "ବିକ୍ରି ଓ ବାକି", "ମୋ ଷ୍ଟକ୍", "ଗ୍ରାହକ"], "pa-IN": ["ਝਲਕ", "ਵਿਕਰੀ ਅਤੇ ਉਧਾਰ", "ਮੇਰਾ ਸਟਾਕ", "ਗਾਹਕ"], "sa-IN": ["सिंहावलोकनम्", "विक्रयः ऋणं च", "मम सञ्चयः", "ग्राहकाः"], "sat-IN": ["ᱧᱮᱞ ᱧᱮᱞ", "ᱵᱤᱠᱨᱤ ᱟᱨ ᱠᱷᱟᱹᱡᱤ", "ᱤᱧᱟᱜ ᱥᱴᱚᱠ", "ᱜᱟᱦᱟᱠ"], "sd-IN": ["جائزو", "وڪرو ۽ اوڌر", "منهنجو اسٽاڪ", "گراهڪ"], "ta-IN": ["கண்ணோட்டம்", "விற்பனை மற்றும் கடன்", "என் இருப்பு", "வாடிக்கையாளர்கள்"], "te-IN": ["సారాంశం", "అమ్మకాలు మరియు బాకీ", "నా స్టాక్", "కస్టమర్లు"], "ur-IN": ["جائزہ", "فروخت اور ادھار", "میرا اسٹاک", "گاہک"]
};
const interfaceSelect = $("#interfaceLanguageSelect"); fillLanguageSelect(interfaceSelect, LANGUAGES.some(([code]) => code === interfaceLanguage) ? interfaceLanguage : "en-IN");
function setInterfaceLanguage(code) {
  interfaceLanguage = code; localStorage.setItem("dukaan-dost-interface-language", code);
  document.documentElement.lang = code.slice(0, 2); document.documentElement.dir = rtlLanguages.has(code) ? "rtl" : "ltr";
  const [overview, sales, stock, customers] = NAV_TRANSLATIONS[code] || ["Overview", "Sales & udhaar", "My stock", "Customers"];
  const translations = { ...(UI_TRANSLATIONS[code] || {}), Overview: overview, "Sales & udhaar": sales, "My stock": stock, Customers: customers };
  const navLabels = { home: "Overview", sales: "Sales & udhaar", stock: "My stock", customers: "Customers" };
  $$(".nav-item").forEach(button => {
    const source = navLabels[button.dataset.view];
    const labelNode = [...button.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (labelNode && source) labelNode.textContent = ` ${translations[source] || source} `;
  });
  $$(".quick-title").forEach(el => { const source = el.dataset.source || el.textContent; el.dataset.source = source; el.textContent = translations[source] || source; });
  ["#interfaceLanguageSelect", "#languageSelect"].forEach(selector => { $(selector).closest(".top-actions")?.setAttribute("lang", code.slice(0, 2)); });
  $(".voice-language-label").textContent = translations.Voice || "Voice";
  $(".language-label:not(.voice-language-label)").textContent = translations.App || "App";
}
interfaceSelect.addEventListener("change", () => setInterfaceLanguage(interfaceSelect.value));
setInterfaceLanguage(interfaceSelect.value);

$$('[data-action]').forEach(button => button.addEventListener("click", () => button.dataset.action === "summary" ? showSummary() : openModal(button.dataset.action)));
$("#micButton").addEventListener("click", () => beginListen("main"));
$("#modalSpeak").addEventListener("click", () => beginListen("modal"));
$("#reviewEntry").addEventListener("click", makeReview);
$("#answerClarification").addEventListener("click", () => { $("#reviewEntry").closest(".modal-buttons").hidden = false; makeReview(); });
$("#confirmEntry").addEventListener("click", saveEntry);
$("#editEntry").addEventListener("click", () => { $("#reviewBox").hidden = true; $("#confirmButtons").hidden = true; $("#reviewEntry").closest(".modal-buttons").hidden = false; $("#entryInput").focus(); });
$("#closeModal").addEventListener("click", closeModal);
$("#modalBackdrop").addEventListener("click", e => { if (e.target === $("#modalBackdrop")) closeModal(); });
$("#askDost").addEventListener("click", showSummary);
$$(".suggestion").forEach(button => button.addEventListener("click", () => /sale/i.test(button.dataset.say) ? showSummary() : (openModal("stock"), $("#entryInput").value = button.dataset.say)));
$$('.nav-item').forEach(button => {
  button.dataset.baseLabel ||= button.textContent.trim();
  button.addEventListener("click", () => {
    $$(".nav-item").forEach(item => item.classList.remove("active")); button.classList.add("active");
    const views = { sales: "sale", stock: "stock", customers: "credit" };
    if (views[button.dataset.view]) openModal(views[button.dataset.view]);
    $(".sidebar").classList.remove("open");
  });
});
$(".mobile-menu").addEventListener("click", () => $(".sidebar").classList.toggle("open"));
document.addEventListener("keydown", e => { if (e.key === "Escape") closeModal(); if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !$("#modalBackdrop").hidden) makeReview(); });

function enterApp(session = null) {
  userSession = session;
  $("#authScreen").hidden = true; $(".app-shell").classList.add("authenticated");
  if (session?.user) {
    const name = session.user.user_metadata?.full_name || session.user.user_metadata?.name || session.user.email?.split("@")[0] || "Shop owner";
    $("#profileName").textContent = name; $("#profileEmail").textContent = session.user.email || "Signed in with Google";
    $("#profileAvatar").textContent = name.split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
    $("#welcomeName").textContent = name.split(/\s+/)[0]; void loadCloudEntries();
  } else {
    $("#profileName").textContent = "Demo shop"; $("#profileEmail").textContent = "Saved on this device";
    $("#profileAvatar").textContent = "DD"; $("#welcomeName").textContent = "friend"; renderDashboard();
  }
}
async function loadCloudEntries() {
  if (!supabaseClient || !userSession) return;
  const { data, error } = await supabaseClient.from("shop_entries").select("id,action,transcript,amount,details,created_at").order("created_at", { ascending: false }).limit(1000);
  if (error) { toast("Couldn’t load shop records. Check the database setup."); return; }
  cloudEntries = data || []; renderDashboard();
}
$("#googleSignIn").addEventListener("click", async () => {
  const message = $("#authMessage");
  if (!hasSupabaseConfig) { message.textContent = "Google sign-in needs a Supabase URL and public key in config.js, then Google OAuth setup in Supabase."; return; }
  if (!supabaseClient) { message.textContent = "Connecting to your sign-in service. Please try again shortly."; return; }
  message.textContent = "Connecting to Google…";
  const returnUrl = new URL(window.location.href);
  returnUrl.search = ""; returnUrl.hash = "";
  const { error } = await supabaseClient.auth.signInWithOAuth({ provider: "google", options: { redirectTo: returnUrl.href } });
  if (error) message.textContent = `Couldn’t start Google sign-in: ${error.message}`;
});
$("#demoSignIn").addEventListener("click", () => {
  if (!savedEntries.length) {
    const now = new Date().toISOString();
    savedEntries.push(
      { action: "sale", transcript: "Sample sales for today", amount: 8450, created_at: now, details: { sample: true } },
      { action: "credit_payment", transcript: "Sample customer payments received", amount: 1200, created_at: now, details: { sample: true } },
      { action: "stock", transcript: "Basmati rice is running low · 5 kg left", amount: 0, created_at: now, details: { sample: true, item: "Basmati rice", quantity: "5 kg" } }
    );
    localStorage.setItem("dukaan-dost-entries", JSON.stringify(savedEntries));
  }
  localStorage.setItem("dukaan-dost-demo-session", "true"); enterApp();
});
$("#signOutButton").addEventListener("click", async () => {
  if (userSession && supabaseClient) await supabaseClient.auth.signOut();
  localStorage.removeItem("dukaan-dost-demo-session"); userSession = null; cloudEntries = [];
  $(".app-shell").classList.remove("authenticated"); $("#authScreen").hidden = false;
});
async function initializeAuth() {
  if (supabaseClient) {
    const { data } = await supabaseClient.auth.getSession();
    if (data.session) enterApp(data.session);
    else if (localStorage.getItem("dukaan-dost-demo-session") === "true") enterApp();
    supabaseClient.auth.onAuthStateChange((event, session) => { if (session) enterApp(session); else if (event === "SIGNED_OUT") { $(".app-shell").classList.remove("authenticated"); $("#authScreen").hidden = false; } });
  } else if (localStorage.getItem("dukaan-dost-demo-session") === "true") enterApp();
}
function startAuth() {
  if (!hasSupabaseConfig) { void initializeAuth(); return; }
  $("#googleSignIn").disabled = true;
  const script = document.createElement("script"); script.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
  script.onload = () => {
    if (window.supabase?.createClient) { supabaseClient = window.supabase.createClient(appConfig.supabaseUrl, appConfig.supabaseAnonKey); $("#googleSignIn").disabled = false; }
    else $("#authMessage").textContent = "Could not load the sign-in service. Check your connection and reload.";
    void initializeAuth();
  };
  script.onerror = () => { $("#authMessage").textContent = "Could not load the sign-in service. Check your connection and reload."; void initializeAuth(); };
  document.head.append(script);
}
renderDashboard(); startAuth();
