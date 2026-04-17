import React, { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection,
  getDocs,
  onSnapshot,
  query,
  where,
  doc,
  updateDoc,
  deleteDoc,
  getDoc,
  setDoc
} from "firebase/firestore";
import { getAuth, createUserWithEmailAndPassword } from "firebase/auth";
import { db } from "../firebaseConfig";
import "./AdminVerification.css";

export default function AdminVerificationPanel() {
  const navigate = useNavigate();
  const auth = getAuth();

  const [pendingVerifications, setPendingVerifications] = useState([]);
  const [approvedDrivers, setApprovedDrivers] = useState([]);
  const [rejectedApplications, setRejectedApplications] = useState([]);
  const [selectedApplication, setSelectedApplication] = useState(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");
  const [showRejectionModal, setShowRejectionModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({
    totalPending: 0,
    totalApproved: 0,
    totalRejected: 0,
    todayApproved: 0,
    todayRejected: 0
  });

  // Fetch all verification data
  const fetchVerificationData = useCallback(async () => {
    setLoading(true);
    try {
      const [pendingSnap, approvedSnap, rejectedSnap] = await Promise.all([
        getDocs(query(collection(db, "pending_verifications"), where("status", "==", "pending"))),
        getDocs(query(collection(db, "pending_verifications"), where("status", "==", "approved"))),
        getDocs(query(collection(db, "pending_verifications"), where("status", "==", "rejected")))
      ]);

      const pendingData = pendingSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      const approvedData = approvedSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      const rejectedData = rejectedSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

      // Calculate today's stats
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      
      const todayApproved = approvedData.filter(app => {
        const approvedDate = app.reviewedAt?.toDate ? app.reviewedAt.toDate() : new Date(app.reviewedAt);
        return approvedDate >= today;
      }).length;

      const todayRejected = rejectedData.filter(app => {
        const rejectedDate = app.reviewedAt?.toDate ? app.reviewedAt.toDate() : new Date(app.reviewedAt);
        return rejectedDate >= today;
      }).length;

      setPendingVerifications(pendingData);
      setApprovedDrivers(approvedData.slice(0, 10)); // Last 10 approved
      setRejectedApplications(rejectedData.slice(0, 10)); // Last 10 rejected
      
      setStats({
        totalPending: pendingData.length,
        totalApproved: approvedData.length,
        totalRejected: rejectedData.length,
        todayApproved,
        todayRejected
      });

    } catch (error) {
      console.error("Error fetching verification data:", error);
      alert("Error loading verification data");
    } finally {
      setLoading(false);
    }
  }, []);

  // Real-time listener for pending verifications
  useEffect(() => {
    const q = query(collection(db, "pending_verifications"), where("status", "==", "pending"));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const updatedPending = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setPendingVerifications(updatedPending);
      setStats(prev => ({ ...prev, totalPending: updatedPending.length }));
    });

    return () => unsubscribe();
  }, []);

  // Load initial data
  useEffect(() => {
    fetchVerificationData();
  }, [fetchVerificationData]);

  // View application details
  const viewApplication = (application) => {
    setSelectedApplication(application);
    setModalVisible(true);
  };

  // Approve application
  const approveApplication = async (application) => {
    try {
      // Create user account first
      const userCredential = await createUserWithEmailAndPassword(
        auth, 
        application.email, 
        "TempPassword123!" // Temporary password, user should reset
      );
      
      const userId = userCredential.user.uid;

      // Prepare driver data for users collection
      const driverData = {
        uid: userId,
        email: application.email,
        name: application.name,
        phone: application.phone,
        profileImage: application.profileImage,
        userType: "driver",
        role: "driver",
        status: "active",
        isOnline: false,
        createdAt: new Date().toISOString(),
        
        driverProfile: {
          name: application.name,
          email: application.email,
          phone: application.phone,
          cnic: application.cnic,
          dob: application.dob,
          gender: application.gender,
          profileImage: application.profileImage,
          
          vehicleType: application.vehicleType,
          vehicleBrand: application.vehicleBrand,
          vehicleNumber: application.vehicleNumber,
          
          licenseNumber: application.licenseNumber,
          expiryDate: application.expiryDate,
          issuingAuthority: application.issuingAuthority,
          licenseImage: application.licenseImage,
          
          verificationStatus: "approved",
          verifiedAt: new Date().toISOString(),
          verifiedBy: "admin"
        }
      };

      // Save to users collection
      await setDoc(doc(db, "users", userId), driverData);

      // Update verification status
      await updateDoc(doc(db, "pending_verifications", application.id), {
        status: "approved",
        reviewedBy: "admin",
        reviewedAt: new Date().toISOString(),
        approvedUserId: userId
      });

      // Send approval email (you'll implement this)
      await sendEmailNotification(application.email, "approved", application.name);

      // Update local state
      setPendingVerifications(prev => prev.filter(app => app.id !== application.id));
      setApprovedDrivers(prev => [{
        ...application,
        status: "approved",
        reviewedAt: new Date().toISOString(),
        approvedUserId: userId
      }, ...prev].slice(0, 10));
      
      setStats(prev => ({
        ...prev,
        totalPending: prev.totalPending - 1,
        totalApproved: prev.totalApproved + 1,
        todayApproved: prev.todayApproved + 1
      }));

      setModalVisible(false);
      alert(`Application approved! Account created for ${application.name}`);

    } catch (error) {
      console.error("Error approving application:", error);
      alert("Error approving application: " + error.message);
    }
  };

  // Reject application
  const rejectApplication = async (application) => {
    if (!rejectionReason.trim()) {
      alert("Please provide a rejection reason");
      return;
    }

    try {
      // Update verification status
      await updateDoc(doc(db, "pending_verifications", application.id), {
        status: "rejected",
        reviewedBy: "admin",
        reviewedAt: new Date().toISOString(),
        rejectionReason: rejectionReason.trim()
      });

      // Delete user data if exists in users collection (pending status)
      try {
        const userDoc = await getDoc(doc(db, "users", application.userId));
        if (userDoc.exists() && userDoc.data().status === "pending_verification") {
          await deleteDoc(doc(db, "users", application.userId));
        }
      } catch (error) {
        console.log("No user data to delete or error deleting:", error);
      }

      // Send rejection email
      await sendEmailNotification(application.email, "rejected", application.name, rejectionReason);

      // Update local state
      setPendingVerifications(prev => prev.filter(app => app.id !== application.id));
      setRejectedApplications(prev => [{
        ...application,
        status: "rejected",
        reviewedAt: new Date().toISOString(),
        rejectionReason: rejectionReason.trim()
      }, ...prev].slice(0, 10));
      
      setStats(prev => ({
        ...prev,
        totalPending: prev.totalPending - 1,
        totalRejected: prev.totalRejected + 1,
        todayRejected: prev.todayRejected + 1
      }));

      setShowRejectionModal(false);
      setModalVisible(false);
      setRejectionReason("");
      
      alert(`Application rejected for ${application.name}`);

    } catch (error) {
      console.error("Error rejecting application:", error);
      alert("Error rejecting application: " + error.message);
    }
  };

  // Email notification function (placeholder - implement with your email service)
  const sendEmailNotification = async (email, type, name, reason = "") => {
    // Implement with your email service (SendGrid, AWS SES, etc.)
    console.log(`Email sent to ${email}: ${type} notification for ${name}`);
    
    // Example implementation:
    try {
      const response = await fetch('/api/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: email,
          subject: type === 'approved' 
            ? 'DriveMate - Application Approved' 
            : 'DriveMate - Application Rejected',
          template: type,
          data: { name, reason }
        })
      });
      
      if (!response.ok) throw new Error('Email sending failed');
    } catch (error) {
      console.error('Email notification error:', error);
    }
  };

  // Format date
  const formatDate = (dateString) => {
    if (!dateString) return "N/A";
    try {
      const date = dateString.toDate ? dateString.toDate() : new Date(dateString);
      return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      });
    } catch {
      return "Invalid Date";
    }
  };

  // Format time ago
  const formatTimeAgo = (dateString) => {
    if (!dateString) return "N/A";
    try {
      const date = dateString.toDate ? dateString.toDate() : new Date(dateString);
      const now = new Date();
      const diffMs = now - date;
      const diffMins = Math.floor(diffMs / 60000);
      const diffHrs = Math.floor(diffMins / 60);
      const diffDays = Math.floor(diffHrs / 24);

      if (diffMins < 1) return "Just now";
      if (diffMins < 60) return `${diffMins}m ago`;
      if (diffHrs < 24) return `${diffHrs}h ago`;
      if (diffDays < 7) return `${diffDays}d ago`;
      return formatDate(dateString);
    } catch {
      return "N/A";
    }
  };

  const handleModuleClick = (module) => {
    navigate(`/${module}`);
  };

  if (loading) {
    return (
      <div className="dashboard-loading">
        <div className="loading-spinner"></div>
        <p>Loading Verification Panel...</p>
      </div>
    );
  }

  return (
    <div className="dashboard-container">
      {/* Sidebar */}
      <div className="sidebar">
        <div className="sidebar-header">
          <h2>DriveMate AI</h2>
          <p className="sidebar-subtitle">Admin Panel</p>
          <div className="connection-status">
            <span className="status-dot connected"></span>
            Live Connection
          </div>
        </div>
        <nav className="sidebar-nav">
          <div className="nav-section">
            <h3>MAIN MODULES</h3>
            <button className="nav-item" onClick={() => handleModuleClick("dashboard")}>
              <span className="icon">📊</span>
              <span>Dashboard</span>
            </button>
            <button className="nav-item active">
              <span className="icon">✅</span>
              <span>Driver Verification</span>
            </button>
            <button className="nav-item" onClick={() => handleModuleClick("users")}>
              <span className="icon">👥</span>
              <span>User Management</span>
            </button>
            <button className="nav-item" onClick={() => handleModuleClick("monitoring")}>
              <span className="icon">🚗</span>
              <span>Live Monitoring</span>
            </button>
              <button className="nav-item" onClick={() => handleModuleClick("trips")}>
              <span className="icon">📍</span>
              <span>Trip Management</span>
            </button>
          </div>
        </nav>
        <div className="sidebar-footer">
          <button className="refresh-btn" onClick={fetchVerificationData}>
            <span className="icon">🔄</span> Refresh Data
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="main-content">
        <header className="dashboard-header">
          <div className="header-title">
            <h1>Driver Verification Panel</h1>
            <p>Review and approve driver applications</p>
          </div>
          <div className="header-info">
            <span>Welcome, Admin</span>
            <div className="current-time">{new Date().toLocaleTimeString()}</div>
          </div>
        </header>

        {/* Stats Grid */}
        <div className="stats-grid">
          <div className="stat-card" style={{ '--card-color': '#F59E0B' }}>
            <div className="stat-icon">⏳</div>
            <div className="stat-info">
              <h3>{stats.totalPending}</h3>
              <p>Pending Verifications</p>
            </div>
          </div>
          <div className="stat-card" style={{ '--card-color': '#10B981' }}>
            <div className="stat-icon">✅</div>
            <div className="stat-info">
              <h3>{stats.totalApproved}</h3>
              <p>Total Approved</p>
            </div>
          </div>
          <div className="stat-card" style={{ '--card-color': '#EF4444' }}>
            <div className="stat-icon">❌</div>
            <div className="stat-info">
              <h3>{stats.totalRejected}</h3>
              <p>Total Rejected</p>
            </div>
          </div>
          <div className="stat-card" style={{ '--card-color': '#3B82F6' }}>
            <div className="stat-icon">📈</div>
            <div className="stat-info">
              <h3>{stats.todayApproved}</h3>
              <p>Approved Today</p>
            </div>
          </div>
        </div>

        {/* Content Sections */}
        <div className="content-sections">
          {/* Pending Verifications */}
          <div className="content-card">
            <div className="card-header">
              <h3>Pending Verifications ({pendingVerifications.length})</h3>
              <span className="badge pending">Action Required</span>
            </div>
            <div className="applications-list">
              {pendingVerifications.length > 0 ? (
                pendingVerifications.map(application => (
                  <div key={application.id} className="application-item pending">
                    <div className="application-main">
                      <div className="app-avatar">
                        {application.profileImage ? (
                          <img src={application.profileImage} alt={application.name} />
                        ) : (
                          <div className="avatar-placeholder">👤</div>
                        )}
                      </div>
                      <div className="app-info">
                        <div className="app-header">
                          <strong>{application.name}</strong>
                          <span className="app-time">{formatTimeAgo(application.submittedAt)}</span>
                        </div>
                        <div className="app-details">
                          <span>📧 {application.email}</span>
                          <span>📞 {application.phone}</span>
                          <span>🆔 {application.cnic}</span>
                        </div>
                        <div className="app-vehicle">
                          <span>🚗 {application.vehicleType} • {application.vehicleBrand}</span>
                          <span>🔢 {application.vehicleNumber}</span>
                        </div>
                      </div>
                    </div>
                    <div className="app-actions">
                      <button 
                        className="btn-view"
                        onClick={() => viewApplication(application)}
                      >
                        👁️ View
                      </button>
                      <button 
                        className="btn-approve"
                        onClick={() => approveApplication(application)}
                      >
                        ✅ Approve
                      </button>
                      <button 
                        className="btn-reject"
                        onClick={() => {
                          setSelectedApplication(application);
                          setShowRejectionModal(true);
                        }}
                      >
                        ❌ Reject
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div className="no-data">
                  <span>🎉</span>
                  <p>No pending verifications</p>
                </div>
              )}
            </div>
          </div>

          {/* Recently Approved */}
          <div className="content-card">
            <div className="card-header">
              <h3>Recently Approved</h3>
            </div>
            <div className="applications-list">
              {approvedDrivers.length > 0 ? (
                approvedDrivers.map(application => (
                  <div key={application.id} className="application-item approved">
                    <div className="application-main">
                      <div className="app-avatar">
                        {application.profileImage ? (
                          <img src={application.profileImage} alt={application.name} />
                        ) : (
                          <div className="avatar-placeholder">👤</div>
                        )}
                      </div>
                      <div className="app-info">
                        <div className="app-header">
                          <strong>{application.name}</strong>
                          <span className="app-time">{formatTimeAgo(application.reviewedAt)}</span>
                        </div>
                        <div className="app-details">
                          <span>📧 {application.email}</span>
                          <span>🚗 {application.vehicleNumber}</span>
                        </div>
                        <div className="app-status approved">Approved</div>
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="no-data">
                  <span>📝</span>
                  <p>No approved applications yet</p>
                </div>
              )}
            </div>
          </div>

          {/* Recently Rejected */}
          <div className="content-card">
            <div className="card-header">
              <h3>Recently Rejected</h3>
            </div>
            <div className="applications-list">
              {rejectedApplications.length > 0 ? (
                rejectedApplications.map(application => (
                  <div key={application.id} className="application-item rejected">
                    <div className="application-main">
                      <div className="app-avatar">
                        {application.profileImage ? (
                          <img src={application.profileImage} alt={application.name} />
                        ) : (
                          <div className="avatar-placeholder">👤</div>
                        )}
                      </div>
                      <div className="app-info">
                        <div className="app-header">
                          <strong>{application.name}</strong>
                          <span className="app-time">{formatTimeAgo(application.reviewedAt)}</span>
                        </div>
                        <div className="app-details">
                          <span>📧 {application.email}</span>
                          <span>❌ {application.rejectionReason}</span>
                        </div>
                        <div className="app-status rejected">Rejected</div>
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="no-data">
                  <span>✅</span>
                  <p>No rejected applications</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Application Detail Modal */}
      {modalVisible && selectedApplication && (
        <div className="modal-overlay">
          <div className="modal large-modal">
            <div className="modal-header">
              <h2>Application Details</h2>
              <button className="close-btn" onClick={() => setModalVisible(false)}>×</button>
            </div>
            <div className="modal-body">
              <div className="application-detail">
                {/* Personal Information */}
                <div className="detail-section">
                  <h3>👤 Personal Information</h3>
                  <div className="detail-grid">
                    <div className="detail-item">
                      <label>Full Name</label>
                      <span>{selectedApplication.name}</span>
                    </div>
                    <div className="detail-item">
                      <label>Email</label>
                      <span>{selectedApplication.email}</span>
                    </div>
                    <div className="detail-item">
                      <label>Phone</label>
                      <span>{selectedApplication.phone}</span>
                    </div>
                    <div className="detail-item">
                      <label>CNIC</label>
                      <span>{selectedApplication.cnic}</span>
                    </div>
                    <div className="detail-item">
                      <label>Date of Birth</label>
                      <span>{formatDate(selectedApplication.dob)}</span>
                    </div>
                    <div className="detail-item">
                      <label>Gender</label>
                      <span>{selectedApplication.gender}</span>
                    </div>
                  </div>
                  {selectedApplication.profileImage && (
                    <div className="image-preview">
                      <label>Profile Picture</label>
                      <img src={selectedApplication.profileImage} alt="Profile" />
                    </div>
                  )}
                </div>

                {/* Vehicle Information */}
                <div className="detail-section">
                  <h3>🚗 Vehicle Information</h3>
                  <div className="detail-grid">
                    <div className="detail-item">
                      <label>Vehicle Type</label>
                      <span>{selectedApplication.vehicleType}</span>
                    </div>
                    <div className="detail-item">
                      <label>Vehicle Brand</label>
                      <span>{selectedApplication.vehicleBrand}</span>
                    </div>
                    <div className="detail-item">
                      <label>Registration Number</label>
                      <span>{selectedApplication.vehicleNumber}</span>
                    </div>
                  </div>
                </div>

                {/* License Information */}
                <div className="detail-section">
                  <h3>📄 License Information</h3>
                  <div className="detail-grid">
                    <div className="detail-item">
                      <label>License Number</label>
                      <span>{selectedApplication.licenseNumber}</span>
                    </div>
                    <div className="detail-item">
                      <label>Expiry Date</label>
                      <span>{formatDate(selectedApplication.expiryDate)}</span>
                    </div>
                    <div className="detail-item">
                      <label>Issuing Authority</label>
                      <span>{selectedApplication.issuingAuthority}</span>
                    </div>
                  </div>
                  {selectedApplication.licenseImage && (
                    <div className="image-preview">
                      <label>License Picture</label>
                      <img src={selectedApplication.licenseImage} alt="Driver License" />
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button 
                className="btn-reject"
                onClick={() => {
                  setModalVisible(false);
                  setShowRejectionModal(true);
                }}
              >
                ❌ Reject Application
              </button>
              <button 
                className="btn-approve"
                onClick={() => approveApplication(selectedApplication)}
              >
                ✅ Approve Application
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rejection Reason Modal */}
      {showRejectionModal && selectedApplication && (
        <div className="modal-overlay">
          <div className="modal">
            <div className="modal-header">
              <h2>Reject Application</h2>
              <button className="close-btn" onClick={() => setShowRejectionModal(false)}>×</button>
            </div>
            <div className="modal-body">
              <div className="rejection-form">
                <p>You are rejecting <strong>{selectedApplication.name}</strong>'s application.</p>
                <div className="form-group">
                  <label>Rejection Reason *</label>
                  <textarea
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder="Please provide a clear reason for rejection..."
                    rows="4"
                  />
                </div>
                <p className="form-note">This reason will be sent to the applicant via email.</p>
              </div>
            </div>
            <div className="modal-footer">
              <button 
                className="btn-secondary"
                onClick={() => setShowRejectionModal(false)}
              >
                Cancel
              </button>
              <button 
                className="btn-danger"
                onClick={() => rejectApplication(selectedApplication)}
                disabled={!rejectionReason.trim()}
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}