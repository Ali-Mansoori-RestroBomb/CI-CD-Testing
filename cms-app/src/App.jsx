import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import CmsLayout from './CmsLayout.jsx';
import StaticPagesPage from './editor/StaticPagesPage.jsx';
import StaticPageEditorPage from './editor/StaticPageEditorPage.jsx';
import BlogPostsPage from './editor/BlogPostsPage.jsx';
import BlogEditorPage from './editor/BlogEditorPage.jsx';

export function CmsRoutes() {
  return (
    <Routes>
      <Route element={<CmsLayout />}>
        <Route index element={<Navigate to="/pages" replace />} />
        <Route path="pages" element={<StaticPagesPage />} />
        <Route path="pages/:id" element={<StaticPageEditorPage />} />
        <Route path="blog" element={<BlogPostsPage />} />
        <Route path="blog/:id" element={<BlogEditorPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/pages" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <CmsRoutes />
    </BrowserRouter>
  );
}
