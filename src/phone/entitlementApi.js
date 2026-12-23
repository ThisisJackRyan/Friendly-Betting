export const logsDeniedReads = () => false;
export const subscribeEntitlement = (uid, cb) => { cb(null); return () => {}; };
export const fetchEntitlement = async () => null;
