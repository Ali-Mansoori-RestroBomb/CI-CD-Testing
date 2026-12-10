import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessionProvider } from './session.jsx';
import RequireCmsUser from './RequireCmsUser.jsx';
import CmsLayout from './CmsLayout.jsx';
import LoginPage from './LoginPage.jsx';
import ChangePasswordPage from './ChangePasswordPage.jsx';
import StaticPagesPage from './editor/StaticPagesPage.jsx';
import StaticPageEditorPage from './editor/StaticPageEditorPage.jsx';
import BlogPostsPage from './editor/BlogPostsPage.jsx';
import BlogEditorPage from './editor/BlogEditorPage.jsx';
// CI-CD Trigger for CMS 12
export function CmsRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireCmsUser><CmsLayout /></RequireCmsUser>}>
        <Route index element={<Navigate to="/pages" replace />} />
        <Route path="pages" element={<StaticPagesPage />} />
        <Route path="pages/:id" element={<StaticPageEditorPage />} />
        <Route path="blog" element={<BlogPostsPage />} />
        <Route path="blog/:id" element={<BlogEditorPage />} />
        <Route path="change-password" element={<ChangePasswordPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/pages" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <BrowserRouter>
        <CmsRoutes />
      </BrowserRouter>
    </SessionProvider>
  );
}
