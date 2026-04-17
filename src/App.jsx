import React from "react";
import { BrowserRouter as Router, Routes, Route } from "react-router-dom";
import Welcome from "./pages/Welcome";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import UserManagement from './pages/UserManagement';
import LiveMonitoring from "./pages/LiveMonitoring";
import TripManagement from "./pages/TripManagement";
import AdminVerification from "./pages/AdminVerification";
import AlertsScreen from "./pages/AlertsScreen";

function App() {
  return (
    <Router>
      <Routes>
        {/* Default route → Welcome page */}
        <Route path="/" element={<Welcome />} />

        {/* Login page */}
        <Route path="/login" element={<Login />} />
        <Route path="/Login" element={<Login />} />
       <Route path="/users" element={<UserManagement />} />
       <Route path="/monitoring" element={<LiveMonitoring />} />
        <Route path="/trips" element={<TripManagement />} />
        {/* Dashboard page */}
        
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/Dashboard" element={<Dashboard />} />
        <Route path="/admin-verification" element={<AdminVerification />} />
        <Route path="/AdminVerification" element={<AdminVerification />} />
        <Route path="/alerts" element={<AlertsScreen />} />
      </Routes>
    </Router>
  );
}

export default App;
