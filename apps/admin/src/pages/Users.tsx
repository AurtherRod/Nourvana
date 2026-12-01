import { Route, Routes } from 'react-router-dom';
import { UserDetail } from './UserDetail.js';
import { UserList } from './UserList.js';

export function Users() {
  return (
    <Routes>
      <Route index element={<UserList />} />
      <Route path=":id" element={<UserDetail />} />
    </Routes>
  );
}
