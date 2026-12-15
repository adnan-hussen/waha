const messages={
  cancelled:[
    'Google sign-in did not finish. Try again or use your email.',
    'لم يكتمل تسجيل الدخول باستخدام Google. حاول مجددًا أو استخدم بريدك الإلكتروني.',
    'Google से साइन इन पूरा नहीं हुआ। फिर कोशिश करें या ईमेल से साइन इन करें।'
  ],
  storage:[
    'Open Waha in your browser and allow site data, then try again.',
    'افتح واحة في المتصفح واسمح ببيانات الموقع ثم حاول مجددًا.',
    'Waha को अपने ब्राउज़र में खोलें और साइट डेटा की अनुमति देकर फिर कोशिश करें।'
  ],
  network:[
    'Could not reach sign-in. Check your connection and try again.',
    'تعذر الاتصال بخدمة تسجيل الدخول. تحقق من اتصالك وحاول مرة أخرى.',
    'साइन इन सेवा से संपर्क नहीं हुआ। कनेक्शन जाँचें और फिर कोशिश करें।'
  ],
  credentials:[
    'Check your email and password, then try again.',
    'تحقق من البريد الإلكتروني وكلمة المرور وحاول مجدداً.',
    'ईमेल और पासवर्ड जाँचकर फिर से कोशिश करें।'
  ],
  existing:[
    'This email already has an account. Sign in instead.',
    'هذا البريد مسجل بالفعل. سجّل الدخول.',
    'इस ईमेल का खाता पहले से है। साइन इन करें।'
  ],
  failed:[
    'Sign-in did not finish. Please retry.',
    'لم يكتمل تسجيل الدخول. حاول مرة أخرى.',
    'साइन इन पूरा नहीं हुआ। फिर कोशिश करें।'
  ]
};
export function authFailure(code,lang,google=false) {
  const kind={
    'auth/web-storage-unsupported':'storage','auth/operation-not-supported-in-this-environment':'storage',
    'auth/user-cancelled':'cancelled',
    'auth/redirect-cancelled-by-user':'cancelled','auth/network-request-failed':'network',
    'auth/email-already-in-use':'existing','auth/invalid-email':'credentials',
    'auth/invalid-credential':google?'failed':'credentials','auth/weak-password':'credentials'
  }[code]||'failed';
  const index={ar:1,hi:2}[lang]||0;
  const suffix=kind==='failed' && /^auth\/[a-z-]{1,65}$/.test(code)?' ('+code+')':'';
  return {error:messages[kind][index]+suffix};
}
