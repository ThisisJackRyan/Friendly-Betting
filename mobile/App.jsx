import { Navigate, Outlet, Route, Routes, useLocation, useParams } from 'react-router-dom';
import AppShell from '../src/phone/AppShell';
import { CreateChromeProvider } from '../src/phone/createChrome';
import TabLayout from '../src/phone/TabLayout';
import Landing from '../src/phone/Landing';
import MyBets from '../src/phone/MyBets';
import CreateForm from '../src/phone/CreateForm';
import VoteScreen from '../src/phone/VoteScreen';
import TallyScreen from '../src/phone/TallyScreen';
import NotFound from '../src/phone/NotFound';
import NativeLifecycle from './NativeLifecycle';
import EntitlementSync from '../src/phone/EntitlementSync';
import PushSync from '../src/phone/PushSync';
import Paywall from '../src/phone/Paywall';
import DeleteAccountPage from '../src/phone/DeleteAccountPage';

// /b/{code} is the one bet link; an old /t/{code} link (a result text, a
// deep link) lands there with its query (?s=...) kept, as next.config.js
// redirects it on the web.
function TallyRedirect() {
  const { code } = useParams();
  const { search, hash } = useLocation();
  return <Navigate replace to={{ pathname: `/b/${encodeURIComponent(code)}`, search, hash }} />;
}

function Chrome() {
  return <CreateChromeProvider><AppShell><Outlet /></AppShell></CreateChromeProvider>;
}

export default function App() {
  return <>
    <NativeLifecycle />
    <EntitlementSync />
    <PushSync />
    <div className="app-frame">
      <Routes>
        <Route element={<Chrome />}>
          <Route element={<TabLayout><Outlet /></TabLayout>}>
            <Route index element={<Landing />} />
            <Route path="bets" element={<MyBets />} />
          </Route>
          <Route path="new" element={<CreateForm />} />
          <Route path="new/:type" element={<CreateForm />} />
          <Route path="Bet/:collection/:id" element={<TallyScreen />} />
          <Route path="pro" element={<Paywall />} />
          <Route path="account/delete" element={<DeleteAccountPage />} />
        </Route>
        <Route path="b/:code" element={<VoteScreen />} />
        <Route path="t/:code" element={<TallyRedirect />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </div>
  </>;
}
