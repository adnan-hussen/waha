import {initializeApp} from 'firebase/app';
import {authFailure} from './auth-errors.mjs';
import {getToken,initializeAppCheck,ReCaptchaEnterpriseProvider} from 'firebase/app-check';
import {getAuth,GoogleAuthProvider,signInWithRedirect,getRedirectResult,signInWithEmailAndPassword,
  createUserWithEmailAndPassword,signOut,onAuthStateChanged} from 'firebase/auth';
import {merge} from './observations.mjs';

export async function connect(config) {
  const app=initializeApp(config.firebase);
  const check=initializeAppCheck(app,{provider:new ReCaptchaEnterpriseProvider(config.siteKey),isTokenAutoRefreshEnabled:true});
  getToken(check).catch(()=>{});
  const auth=getAuth(app);
  const marker='waha_google_redirect';
  let loginError;
  window.addEventListener('pageshow',event=>{
    if(event.persisted && sessionStorage.getItem(marker)) location.reload();
  });
  if(sessionStorage.getItem(marker)) {
    sessionStorage.removeItem(marker);
    try {
      await getRedirectResult(auth);
      if(!auth.currentUser) loginError='auth/redirect-cancelled-by-user';
    } catch(e) {loginError=e.code||'auth/redirect-cancelled-by-user';}
  }
  await auth.authStateReady();
  let user=auth.currentUser,owner='',unsubscribe,store;
  const db=()=>store??=import('firebase/firestore').then(lib=>({...lib,db:lib.getFirestore(app)}));
  const state=()=>({ok:true,signedIn:!!user,firebaseReady:true,
    uid:user?.uid,email:user?.email,displayName:user?.displayName});
  let signing=false;
  onAuthStateChanged(auth,next=>{
    if(!signing && next?.uid!==user?.uid) location.reload();
  });
  async function authenticate(request,google=false) {
    signing=true;
    try {
      await request();
      user=auth.currentUser;
      window.onNativeAuth(JSON.stringify({...state(),provider:user?'firebase':'signout'}));
    } catch(e) {
      const failure=authFailure(e.code,document.documentElement.lang,google);
      window.onNativeAuth(JSON.stringify({ok:false,error:failure.error}));
    } finally {signing=false;}
  }
  const active=uid=>uid && owner===uid && auth.currentUser?.uid===uid;
  const error=uid=>{if(active(uid)) window.onFarmSync(uid,'error','');};
  return {
    app,
    bridge:{
      getAuthState:()=>JSON.stringify({...state(),loginError:loginError &&
        authFailure(loginError,document.documentElement.lang,true).error}),
      signInWithGoogle:()=>authenticate(async()=>{
        const provider=new GoogleAuthProvider();
        auth.languageCode=document.documentElement.lang;
        sessionStorage.setItem(marker,'1');
        try {await signInWithRedirect(auth,provider);}
        catch(e) {sessionStorage.removeItem(marker);throw e;}
      },true),
      signInWithEmail:(email,password,register)=>authenticate(()=>
        (register?createUserWithEmailAndPassword:signInWithEmailAndPassword)(auth,email,password)),
      signOut:()=>{
        unsubscribe?.();
        owner='';
        authenticate(()=>signOut(auth));
      },
      async watchFarm(uid) {
        unsubscribe?.();
        owner=uid;
        try {
          const {db:firestore,doc,onSnapshot}=await db();
          if(!active(uid)) return;
          unsubscribe=onSnapshot(doc(firestore,'users',uid,'farms','current'),{includeMetadataChanges:true},snap=>{
            if(!active(uid)) return;
            const {hasPendingWrites,fromCache}=snap.metadata;
            if(!snap.exists() && fromCache) return;
            window.onFarmSync(uid,hasPendingWrites?'pending':fromCache?'cached':'ready',
              snap.exists()?JSON.stringify(snap.data()):'');
          },()=>error(uid));
        } catch {error(uid);}
      },
      async saveFarm(uid,raw) {
        try {
          const {db:firestore,doc,setDoc,serverTimestamp}=await db();
          if(!active(uid)) return;
          const {farmId,name,crop,irrigation,personal}=JSON.parse(raw);
          await setDoc(doc(firestore,'users',uid,'farms','current'),
            {version:1,farmId,name,crop,irrigation,personal,updated:serverTimestamp()});
        } catch {error(uid);}
      }
    },
    async sync(key,local) {
      const uid=owner;
      if(!active(uid)) return;
      const {db:firestore,doc,runTransaction,serverTimestamp}=await db();
      const ref=doc(firestore,'users',uid,'observations',key);
      return runTransaction(firestore,async tx=>{
        if(!active(uid)) return;
        const snap=await tx.get(ref);
        const remote=JSON.parse(snap.data()?.scenes||'{}');
        const result=merge(local,remote);
        if(active(uid) && result.current && (result.current.captured!==remote.current?.captured ||
          result.previous?.captured!==remote.previous?.captured)) {
          tx.set(ref,{scenes:JSON.stringify(result),updated:serverTimestamp()});
        }
        return result;
      });
    }
  };
}
