import { useState, useEffect, createContext, useContext } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { checkAuth } from './api.js';
import LoginPage from './pages/LoginPage.jsx';
import DeliveriesPage from './pages/DeliveriesPage.jsx';
import OrderDetailPage from './pages/OrderDetailPage.jsx';

const AuthContext = createContext({ authed: false, loading: true, setAuthed: () => {} });

export function useAuth() {
  return useContext(AuthContext);
}

function RequireAuth({ children }) {
  const { authed, loading } = useAuth();
  if (loading) return <div className="flex min-h-screen items-center justify-center"><p className="text-gray-500">Loading...</p></div>;
  if (!authed) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  const [authed, setAuthed] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    checkAuth()
      .then((data) => {
        if (data.rider) localStorage.setItem('fleet_rider', JSON.stringify(data.rider));
        setAuthed(true);
      })
      .catch(() => setAuthed(false))
      .finally(() => setLoading(false));
  }, []);

  return (
    <AuthContext.Provider value={{ authed, loading, setAuthed }}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <DeliveriesPage />
              </RequireAuth>
            }
          />
          <Route
            path="/orders/:orderId"
            element={
              <RequireAuth>
                <OrderDetailPage />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthContext.Provider>
  );
}
