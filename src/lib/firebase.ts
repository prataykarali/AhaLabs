import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { CollegeCourse, RoadmapPlan, UserScratchpad, WhiteboardLesson } from '../shared/types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function subscribeToAuth(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}

export async function getCurrentIdToken(): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

export function formatFirebaseAuthError(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  if (code === 'auth/popup-blocked') {
    return 'Browser blocked the Google Sign-In popup. Allow popups for this site and click Continue with Google again.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google Sign-In popup was closed before completing.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This preview domain needs to be authorized under Firebase Authentication -> Settings -> Authorized domains.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while reaching Google Authentication. Check connection and retry.';
  }
  return error instanceof Error ? error.message : 'Unable to complete Google Sign-In.';
}

export async function signInWithGoogle(): Promise<User> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (error) {
    throw new Error(formatFirebaseAuthError(error));
  }
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

function sanitizeId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `doc_${Date.now()}`;
}

export async function ensureUserProfile(user: User, mcpTokenId: string): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName: (user.displayName || user.email || 'Student Builder').slice(0, 120),
        preferredLanguage: 'English',
        dailyLimitMinutes: 60,
        dailyTaskCap: 2,
        weeklyHourCap: 6,
        streakDays: 1,
        mcpTokenId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        ref,
        {
          displayName: (user.displayName || user.email || 'Student Builder').slice(0, 120),
          mcpTokenId,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveBoardToCloud(user: User, lesson: WhiteboardLesson): Promise<void> {
  const safeId = sanitizeId(lesson.id);
  const path = `users/${user.uid}/boards/${safeId}`;
  try {
    const ref = doc(db, 'users', user.uid, 'boards', safeId);
    const existingSnap = await getDoc(ref);
    const createdAt =
      existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
        ? existingSnap.data().createdAt
        : serverTimestamp();
    await setDoc(ref, {
      id: safeId,
      ownerId: user.uid,
      mode: lesson.mode,
      lectureDepth: lesson.lectureDepth || 'quick',
      estimatedMinutes: Math.max(1, Math.min(180, Math.round(lesson.estimatedMinutes || 12))),
      elapsedSeconds: Math.max(0, Math.min(36000, Math.round(lesson.elapsedSeconds || 0))),
      title: lesson.title.slice(0, 180),
      subject: lesson.subject.slice(0, 80),
      language: lesson.language.slice(0, 40),
      prompt: lesson.prompt.slice(0, 4000),
      steps: lesson.steps.slice(0, 60),
      transcript: lesson.transcript.slice(0, 150),
      quiz: (lesson.quiz ?? []).slice(0, 30),
      traps: (lesson.traps ?? []).slice(0, 30),
      createdAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadBoardsFromCloud(user: User): Promise<WhiteboardLesson[]> {
  const path = `users/${user.uid}/boards`;
  try {
    const q = query(collection(db, 'users', user.uid, 'boards'), orderBy('updatedAt', 'desc'), limit(20));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id,
        mode: data.mode,
        lectureDepth: data.lectureDepth ?? 'quick',
        estimatedMinutes: data.estimatedMinutes ?? 12,
        longLectureWarning: (data.estimatedMinutes ?? 12) >= 30,
        elapsedSeconds: data.elapsedSeconds ?? 0,
        title: data.title,
        subject: data.subject,
        language: data.language,
        prompt: data.prompt,
        steps: data.steps ?? [],
        transcript: data.transcript ?? [],
        quiz: data.quiz ?? [],
        traps: data.traps ?? [],
      } as WhiteboardLesson;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveScratchpadToCloud(user: User, pad: UserScratchpad): Promise<void> {
  const safeId = sanitizeId(pad.id);
  const path = `users/${user.uid}/scratchpads/${safeId}`;
  try {
    const ref = doc(db, 'users', user.uid, 'scratchpads', safeId);
    const existingSnap = await getDoc(ref);
    const createdAt =
      existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
        ? existingSnap.data().createdAt
        : serverTimestamp();
    await setDoc(ref, {
      id: safeId,
      ownerId: user.uid,
      ...(pad.boardId ? { boardId: sanitizeId(pad.boardId) } : {}),
      title: pad.title.slice(0, 180),
      annotations: pad.annotations.slice(0, 250),
      createdAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadScratchpadsFromCloud(user: User): Promise<UserScratchpad[]> {
  const path = `users/${user.uid}/scratchpads`;
  try {
    const q = query(collection(db, 'users', user.uid, 'scratchpads'), orderBy('updatedAt', 'desc'), limit(20));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id,
        boardId: data.boardId,
        title: data.title,
        annotations: data.annotations ?? [],
      } as UserScratchpad;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCourseToCloud(user: User, course: CollegeCourse): Promise<void> {
  const safeId = sanitizeId(course.id);
  const path = `users/${user.uid}/courses/${safeId}`;
  try {
    const ref = doc(db, 'users', user.uid, 'courses', safeId);
    const existingSnap = await getDoc(ref);
    const createdAt =
      existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
        ? existingSnap.data().createdAt
        : serverTimestamp();
    await setDoc(ref, {
      id: safeId,
      ownerId: user.uid,
      title: course.title.slice(0, 180),
      code: course.code.slice(0, 40),
      sourceType: course.sourceType,
      ...(course.sourceUrl ? { sourceUrl: course.sourceUrl.slice(0, 1000) } : {}),
      deadlines: course.deadlines.slice(0, 50),
      topics: course.topics.slice(0, 60),
      traps: course.traps.slice(0, 30),
      createdAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadCoursesFromCloud(user: User): Promise<CollegeCourse[]> {
  const path = `users/${user.uid}/courses`;
  try {
    const q = query(collection(db, 'users', user.uid, 'courses'), orderBy('updatedAt', 'desc'), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id,
        title: data.title,
        code: data.code,
        sourceType: data.sourceType,
        sourceUrl: data.sourceUrl,
        deadlines: data.deadlines ?? [],
        topics: data.topics ?? [],
        traps: data.traps ?? [],
      } as CollegeCourse;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveRoadmapToCloud(user: User, roadmap: RoadmapPlan): Promise<void> {
  const safeId = sanitizeId(roadmap.id);
  const path = `users/${user.uid}/roadmaps/${safeId}`;
  try {
    const ref = doc(db, 'users', user.uid, 'roadmaps', safeId);
    const existingSnap = await getDoc(ref);
    const createdAt =
      existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
        ? existingSnap.data().createdAt
        : serverTimestamp();
    await setDoc(ref, {
      id: safeId,
      ownerId: user.uid,
      planMode: roadmap.planMode || 'course_x_project',
      difficulty: roadmap.difficulty || 'Intermediate',
      title: roadmap.title.slice(0, 180),
      goal: roadmap.goal.slice(0, 1000),
      dailyLimitMinutes: Math.max(15, Math.min(480, Math.round(roadmap.dailyLimitMinutes))),
      dailyTaskCap: Math.max(1, Math.min(12, Math.round(roadmap.dailyTaskCap))),
      weeklyHourCap: Math.max(1, Math.min(60, roadmap.weeklyHourCap)),
      projects: roadmap.projects.slice(0, 12),
      dailyLog: roadmap.dailyLog ?? {},
      bookmarked: Boolean(roadmap.bookmarked),
      portfolioSummary: (roadmap.portfolioSummary ?? '').slice(0, 8000),
      createdAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadRoadmapsFromCloud(user: User): Promise<RoadmapPlan[]> {
  const path = `users/${user.uid}/roadmaps`;
  try {
    const q = query(collection(db, 'users', user.uid, 'roadmaps'), orderBy('updatedAt', 'desc'), limit(15));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id,
        planMode: data.planMode ?? 'course_x_project',
        difficulty: data.difficulty ?? 'Intermediate',
        title: data.title,
        goal: data.goal,
        dailyLimitMinutes: data.dailyLimitMinutes,
        dailyTaskCap: data.dailyTaskCap,
        weeklyHourCap: data.weeklyHourCap,
        projects: data.projects ?? [],
        dailyLog: data.dailyLog ?? {},
        bookmarked: Boolean(data.bookmarked),
        portfolioSummary: data.portfolioSummary,
      } as RoadmapPlan;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
