import { useEffect, useState } from 'react';
const CREATOR = { uid: 'maya', providerData: [{ providerId: 'phone' }] };
const VOTER = { uid: 'nora', providerData: [] };
const who = () => (/^\/b\/v-/.test(window.location.pathname) ? VOTER : CREATOR);
export const refreshIdentity = () => {};
export const watchIdentity = (cb) => { cb(who()); return () => {}; };
export function useIdentity() {
  const [user, setUser] = useState(null);
  useEffect(() => { setUser(who()); }, []);
  return user;
}
export const useSignedInUser = useIdentity;
export const savedName = () => (typeof window !== 'undefined' && /^\/b\/v-/.test(window.location.pathname) ? 'Nora' : 'Maya');
export const rememberName = () => {};
export const creatorName = () => 'Maya';
