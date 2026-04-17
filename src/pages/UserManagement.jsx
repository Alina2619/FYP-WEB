import React, { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection,
  doc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
  setDoc
} from "firebase/firestore";
import { createUserWithEmailAndPassword, sendEmailVerification } from "firebase/auth";
import { db, auth } from "../firebaseConfig";
import "./UserManagement.css";

// Enhanced role definitions - Consistent with React Native screens
const ROLES = {
  DRIVER: {
    value: "driver",
    label: "Driver",
    permissions: ["view_trips", "start_trips", "view_profile", "drive_vehicle"],
    description: "Can drive and manage trips",
    icon: "🚗",
    color: "#3B82F6"
  },
  FAMILY: {
    value: "family",
    label: "Family Member",
    permissions: ["view_trips", "view_reports", "monitor_drivers"],
    description: "Can monitor family drivers and trips",
    icon: "👨‍👩‍👧‍👦",
    color: "#10B981"
  },
  PENDING: {
    value: "pending",
    label: "Pending",
    permissions: ["view_profile"],
    description: "Account pending setup completion",
    icon: "⏳",
    color: "#F59E0B"
  }
};

// Account status constants
const ACCOUNT_STATUS = {
  ACTIVE: {
    value: "active",
    label: "Active",
    color: "#10B981",
    icon: "🟢",
    description: "Account is active and can login"
  },
  DEACTIVATED: {
    value: "deactivated",
    label: "Deactivated",
    color: "#EF4444",
    icon: "🔴",
    description: "Account is deactivated and cannot login"
  },
  SUSPENDED: {
    value: "suspended",
    label: "Suspended",
    color: "#F59E0B",
    icon: "🟡",
    description: "Account is temporarily suspended"
  }
};

export default function UserManagement() {
  const navigate = useNavigate();

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [accountStatusFilter, setAccountStatusFilter] = useState("all");

  // Modal states
  const [showUserModal, setShowUserModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [selectedUser, setSelectedUser] = useState(null);
  const [statusAction, setStatusAction] = useState(null);
  const [statusReason, setStatusReason] = useState("");

  // Form state - Consistent with SignUpScreen
  const [userForm, setUserForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    password: "",
    phone: "",
    role: "pending",
    cnic: "",
    gender: "",
    address: "",
    vehicleType: "",
    vehicleBrand: "",
    vehicleNumber: "",
    accountStatus: "active"
  });

  const [formErrors, setFormErrors] = useState({});
  const [isSaving, setIsSaving] = useState(false);

  // REAL-TIME LISTENER - Get users from Firestore
  useEffect(() => {
    setLoading(true);
    
    const usersQuery = query(collection(db, "users"), orderBy("createdAt", "desc"));
    
    const unsubscribe = onSnapshot(usersQuery, (snapshot) => {
      try {
        const usersData = snapshot.docs.map(doc => {
          const data = doc.data();
          const docId = doc.id;
          
          const uid = data.uid || docId;
          
          // Get user role - consistent with React Native
          let userRole = "pending";
          if (data.role === "driver" || data.role === "family") {
            userRole = data.role;
          } else if (data.userType === "driver" || data.userType === "family") {
            userRole = data.userType;
          } else if (data.driverProfile) {
            userRole = "driver";
          }
          
          // Get display name - consistent with React Native
          const firstName = data.firstName || data.driverProfile?.firstName || "";
          const lastName = data.lastName || data.driverProfile?.lastName || "";
          let fullName = data.fullName || "";
          
          if (!fullName && (firstName || lastName)) {
            fullName = `${firstName} ${lastName}`.trim();
          } else if (!fullName && data.name) {
            fullName = data.name;
          } else if (!fullName && data.email) {
            fullName = data.email.split('@')[0];
          } else {
            fullName = "Unknown User";
          }
          
          // Get driver's license information (read-only, from driverProfile)
          const licenseNumber = data.driverProfile?.licenseNumber || "";
          const licenseExpiry = data.driverProfile?.expiryDate ? 
            (data.driverProfile.expiryDate.toDate ? 
              data.driverProfile.expiryDate.toDate() : 
              new Date(data.driverProfile.expiryDate)) : null;
          const issuingAuthority = data.driverProfile?.issuingAuthority || "";
          const licenseVerified = data.driverProfile?.licenseVerification?.result === 'verified' || false;
          
          return {
            id: docId,
            uid: uid,
            firstName: firstName,
            lastName: lastName,
            fullName: fullName,
            name: fullName,
            email: data.email || "",
            role: userRole,
            userType: userRole,
            phone: data.phone || data.driverProfile?.phone || "",
            cnic: data.cnic || data.driverProfile?.cnic || "",
            gender: data.gender || data.driverProfile?.gender || "",
            vehicleType: data.vehicleType || data.driverProfile?.vehicleType || "",
            vehicleBrand: data.vehicleBrand || data.driverProfile?.vehicleBrand || "",
            vehicleNumber: data.vehicleNumber || data.driverProfile?.vehicleNumber || "",
            
            // License Information (READ-ONLY)
            licenseNumber: licenseNumber,
            licenseExpiry: licenseExpiry,
            issuingAuthority: issuingAuthority,
            licenseVerified: licenseVerified,
            licenseVerification: data.driverProfile?.licenseVerification || null,
            
            profileImage: data.profileImage || data.photoURL || data.avatar || null,
            accountStatus: data.accountStatus || "active",
            setupCompleted: data.setupCompleted || false,
            profileCompleted: data.profileCompleted || false,
            deactivatedAt: data.deactivatedAt?.toDate?.() || (data.deactivatedAt ? new Date(data.deactivatedAt) : null),
            deactivatedBy: data.deactivatedBy || "",
            deactivationReason: data.deactivationReason || "",
            activatedAt: data.activatedAt?.toDate?.() || (data.activatedAt ? new Date(data.activatedAt) : null),
            activatedBy: data.activatedBy || "",
            createdAt: data.createdAt?.toDate?.() || new Date(data.createdAt || Date.now()),
            lastLogin: data.lastLogin?.toDate?.() || (data.lastLogin ? new Date(data.lastLogin) : null),
            emailVerified: data.emailVerified || false,
            isOnline: data.isOnline || false,
            driverProfile: data.driverProfile || null,
          };
        });
        
        setUsers(usersData);
      } catch (error) {
        console.error("Error processing users data:", error);
      }
      setLoading(false);
    }, (error) => {
      console.error("Error in users listener:", error);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  // Filter users with useMemo for efficiency
  const filteredUsers = useMemo(() => {
    let filtered = [...users];

    // Search filter
    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase().trim();
      filtered = filtered.filter(user =>
        (user.fullName?.toLowerCase() || "").includes(term) ||
        (user.email?.toLowerCase() || "").includes(term) ||
        (user.phone?.toLowerCase() || "").includes(term) ||
        (user.cnic?.toLowerCase() || "").includes(term) ||
        (user.licenseNumber?.toLowerCase() || "").includes(term) ||
        (user.vehicleNumber?.toLowerCase() || "").includes(term)
      );
    }

    // Role filter
    if (roleFilter !== "all") {
      filtered = filtered.filter(user => user.role === roleFilter);
    }

    // Account status filter
    if (accountStatusFilter !== "all") {
      filtered = filtered.filter(user => user.accountStatus === accountStatusFilter);
    }

    return filtered;
  }, [users, searchTerm, roleFilter, accountStatusFilter]);

  // Form handling
  const handleInputChange = (e) => {
    const { name, value } = e.target;
    
    // Special handling for CNIC and phone
    let processedValue = value;
    if (name === 'phone') {
      processedValue = value.replace(/\D/g, '').slice(0, 11);
    } else if (name === 'cnic') {
      processedValue = value.replace(/[^\d-]/g, '');
    }
    
    setUserForm(prev => ({ ...prev, [name]: processedValue }));
    validateField(name, processedValue);
  };

  const validateField = (name, value) => {
    const errors = { ...formErrors };

    switch (name) {
      case "firstName":
      case "lastName":
        if (!value.trim()) {
          errors[name] = `${name === 'firstName' ? 'First' : 'Last'} name is required`;
        } else if (value.trim().length < 2) {
          errors[name] = `${name === 'firstName' ? 'First' : 'Last'} name must be at least 2 characters`;
        } else if (!/^[A-Za-z\s]+$/.test(value)) {
          errors[name] = `${name === 'firstName' ? 'First' : 'Last'} name can only contain letters`;
        } else {
          delete errors[name];
        }
        break;
        
      case "email":
        if (!value.trim()) {
          errors.email = "Email is required";
        } else if (!/\S+@\S+\.\S+/.test(value)) {
          errors.email = "Email is invalid";
        } else {
          delete errors.email;
        }
        break;
        
      case "password":
        if (!editingUser) {
          if (!value) {
            errors.password = "Password is required";
          } else if (value.length < 6) {
            errors.password = "Password must be at least 6 characters";
          } else if (!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/.test(value)) {
            errors.password = "Password must contain uppercase, lowercase and number";
          } else {
            delete errors.password;
          }
        }
        break;
        
      case "phone":
        if (value && !/^\d{11}$/.test(value)) {
          errors.phone = "Phone number must be 11 digits";
        } else {
          delete errors.phone;
        }
        break;
        
      case "cnic":
        if (value && !/^\d{5}-\d{7}-\d{1}$/.test(value)) {
          errors.cnic = "CNIC must be in format 12345-1234567-1";
        } else {
          delete errors.cnic;
        }
        break;
        
      default:
        break;
    }

    setFormErrors(errors);
  };

  const validateForm = () => {
    const errors = {};
    
    if (!userForm.firstName.trim()) errors.firstName = "First name is required";
    else if (userForm.firstName.trim().length < 2) errors.firstName = "First name must be at least 2 characters";
    else if (!/^[A-Za-z\s]+$/.test(userForm.firstName)) errors.firstName = "First name can only contain letters";
    
    if (!userForm.lastName.trim()) errors.lastName = "Last name is required";
    else if (userForm.lastName.trim().length < 2) errors.lastName = "Last name must be at least 2 characters";
    else if (!/^[A-Za-z\s]+$/.test(userForm.lastName)) errors.lastName = "Last name can only contain letters";
    
    if (!userForm.email.trim()) errors.email = "Email is required";
    else if (!/\S+@\S+\.\S+/.test(userForm.email)) errors.email = "Email is invalid";
    
    if (!editingUser && !userForm.password) errors.password = "Password is required";
    else if (!editingUser && userForm.password.length < 6) errors.password = "Password must be at least 6 characters";
    else if (!editingUser && !/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/.test(userForm.password)) {
      errors.password = "Password must contain uppercase, lowercase and number";
    }
    
    if (userForm.phone && !/^\d{11}$/.test(userForm.phone)) {
      errors.phone = "Phone number must be 11 digits";
    }
    
    if (userForm.cnic && !/^\d{5}-\d{7}-\d{1}$/.test(userForm.cnic)) {
      errors.cnic = "CNIC must be in format 12345-1234567-1";
    }

    setFormErrors(errors);
    
    return Object.keys(errors).length === 0;
  };

  // User actions
  const handleAddUser = () => {
    setEditingUser(null);
    setUserForm({
      firstName: "",
      lastName: "",
      email: "",
      password: "",
      phone: "",
      role: "pending",
      cnic: "",
      gender: "",
      address: "",
      vehicleType: "",
      vehicleBrand: "",
      vehicleNumber: "",
      accountStatus: "active"
    });
    setFormErrors({});
    setShowUserModal(true);
  };

  const handleEditUser = (user) => {
    setEditingUser(user);
    setUserForm({
      firstName: user.firstName || "",
      lastName: user.lastName || "",
      email: user.email || "",
      password: "",
      phone: user.phone || "",
      role: user.role || "pending",
      cnic: user.cnic || "",
      gender: user.gender || "",
      address: user.address || "",
      vehicleType: user.vehicleType || "",
      vehicleBrand: user.vehicleBrand || "",
      vehicleNumber: user.vehicleNumber || "",
      accountStatus: user.accountStatus || "active"
    });
    setFormErrors({});
    setShowUserModal(true);
  };

  const handleDeleteUser = (user) => {
    setSelectedUser(user);
    setShowDeleteModal(true);
  };

  const handleDeactivateUser = (user) => {
    setSelectedUser(user);
    setStatusAction('deactivate');
    setStatusReason("");
    setShowStatusModal(true);
  };

  const handleActivateUser = (user) => {
    setSelectedUser(user);
    setStatusAction('activate');
    setStatusReason("");
    setShowStatusModal(true);
  };

  // Handle creating or updating user
  const handleSaveUser = async () => {
    if (!validateForm()) {
      alert("Please fix all errors before saving.");
      return;
    }

    setIsSaving(true);

    try {
      if (editingUser) {
        // UPDATE EXISTING USER
        const userRef = doc(db, "users", editingUser.id);
        const fullName = `${userForm.firstName.trim()} ${userForm.lastName.trim()}`;
        
        const updateData = {
          firstName: userForm.firstName.trim(),
          lastName: userForm.lastName.trim(),
          fullName: fullName,
          name: fullName,
          email: userForm.email.trim(),
          phone: userForm.phone.trim(),
          role: userForm.role,
          userType: userForm.role,
          cnic: userForm.cnic.trim(),
          gender: userForm.gender,
          address: userForm.address.trim(),
          accountStatus: userForm.accountStatus,
          updatedAt: serverTimestamp()
        };

        // Add driver-specific fields if role is driver
        if (userForm.role === 'driver') {
          updateData.vehicleType = userForm.vehicleType;
          updateData.vehicleBrand = userForm.vehicleBrand;
          updateData.vehicleNumber = userForm.vehicleNumber;
          
          updateData.driverProfile = {
            firstName: userForm.firstName.trim(),
            lastName: userForm.lastName.trim(),
            fullName: fullName,
            phone: userForm.phone.trim(),
            cnic: userForm.cnic.trim(),
            gender: userForm.gender,
            vehicleType: userForm.vehicleType,
            vehicleBrand: userForm.vehicleBrand,
            vehicleNumber: userForm.vehicleNumber,
            updatedAt: serverTimestamp()
          };
          
          // IMPORTANT: Preserve existing license information (read-only)
          if (editingUser.driverProfile?.licenseNumber) {
            updateData.driverProfile.licenseNumber = editingUser.driverProfile.licenseNumber;
          }
          if (editingUser.driverProfile?.expiryDate) {
            updateData.driverProfile.expiryDate = editingUser.driverProfile.expiryDate;
          }
          if (editingUser.driverProfile?.issuingAuthority) {
            updateData.driverProfile.issuingAuthority = editingUser.driverProfile.issuingAuthority;
          }
          if (editingUser.driverProfile?.licenseVerification) {
            updateData.driverProfile.licenseVerification = editingUser.driverProfile.licenseVerification;
          }
        }

        // Remove driverProfile if role changed from driver
        if (editingUser.role === 'driver' && userForm.role !== 'driver') {
          updateData.driverProfile = null;
          updateData.vehicleType = "";
          updateData.vehicleBrand = "";
          updateData.vehicleNumber = "";
        }

        await updateDoc(userRef, updateData);
        
        alert("User updated successfully!");
      } else {
        // CREATE NEW USER
        const userCredential = await createUserWithEmailAndPassword(
          auth, 
          userForm.email.trim(), 
          userForm.password
        );
        
        const authUser = userCredential.user;
        
        await sendEmailVerification(authUser);
        
        const fullName = `${userForm.firstName.trim()} ${userForm.lastName.trim()}`;
        
        const userData = {
          uid: authUser.uid,
          firstName: userForm.firstName.trim(),
          lastName: userForm.lastName.trim(),
          fullName: fullName,
          name: fullName,
          email: userForm.email.trim(),
          phone: userForm.phone.trim(),
          role: "pending",
          userType: "pending",
          accountStatus: userForm.accountStatus,
          cnic: userForm.cnic.trim(),
          gender: userForm.gender,
          address: userForm.address.trim(),
          isOnline: false,
          lastLogin: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          emailVerified: false,
          setupCompleted: false,
          profileCompleted: false,
          vehicleType: userForm.vehicleType || "",
          vehicleBrand: userForm.vehicleBrand || "",
          vehicleNumber: userForm.vehicleNumber || "",
          setupStage: 0,
          requiresSetup: true
        };

        // Add driver-specific fields if vehicle info provided
        if (userForm.vehicleType || userForm.vehicleBrand || userForm.vehicleNumber) {
          userData.driverProfile = {
            firstName: userForm.firstName.trim(),
            lastName: userForm.lastName.trim(),
            fullName: fullName,
            phone: userForm.phone.trim(),
            cnic: userForm.cnic.trim(),
            gender: userForm.gender,
            vehicleType: userForm.vehicleType,
            vehicleBrand: userForm.vehicleBrand,
            vehicleNumber: userForm.vehicleNumber,
            createdAt: serverTimestamp()
          };
        }

        await setDoc(doc(db, "users", authUser.uid), userData);
        
        alert(`User created successfully! An email verification has been sent to ${userForm.email}.`);
      }
      
      setShowUserModal(false);
    } catch (error) {
      console.error("Error saving user:", error);
      
      let errorMessage = "Error saving user: ";
      if (error.code === 'auth/email-already-in-use') {
        errorMessage = "Email already exists";
        setFormErrors(prev => ({ ...prev, email: "Email already exists" }));
      } else if (error.code === 'auth/invalid-email') {
        errorMessage = "Invalid email address";
        setFormErrors(prev => ({ ...prev, email: "Invalid email address" }));
      } else if (error.code === 'auth/weak-password') {
        errorMessage = "Password is too weak";
        setFormErrors(prev => ({ ...prev, password: "Password is too weak" }));
      } else {
        errorMessage = error.message;
      }
      
      alert(errorMessage);
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedUser) return;

    try {
      await deleteDoc(doc(db, "users", selectedUser.id));
      alert("User deleted successfully!");
      setShowDeleteModal(false);
      setSelectedUser(null);
    } catch (error) {
      console.error("Error deleting user:", error);
      alert("Error deleting user: " + error.message);
    }
  };

  const handleUpdateAccountStatus = async () => {
    if (!selectedUser) return;

    try {
      const userRef = doc(db, "users", selectedUser.id);
      const adminName = "Admin User";
      
      const updateData = {
        updatedAt: serverTimestamp()
      };

      if (statusAction === 'deactivate') {
        updateData.accountStatus = "deactivated";
        updateData.deactivatedAt = serverTimestamp();
        updateData.deactivatedBy = adminName;
        updateData.deactivationReason = statusReason;
        updateData.isOnline = false;
      } else {
        updateData.accountStatus = "active";
        updateData.activatedAt = serverTimestamp();
        updateData.activatedBy = adminName;
        updateData.deactivationReason = "";
      }

      await updateDoc(userRef, updateData);
      
      alert(`User ${statusAction === 'deactivate' ? 'deactivated' : 'activated'} successfully!`);
      setShowStatusModal(false);
      setSelectedUser(null);
      setStatusAction(null);
      setStatusReason("");
    } catch (error) {
      console.error("Error updating account status:", error);
      alert("Error updating account status: " + error.message);
    }
  };

  // Utility functions
  const getRoleInfo = (role) => {
    return ROLES[role?.toUpperCase()] || ROLES.PENDING;
  };

  const getAccountStatusInfo = (status) => {
    return ACCOUNT_STATUS[status?.toUpperCase()] || ACCOUNT_STATUS.ACTIVE;
  };

  const formatDate = (date) => {
    if (!date) return "Never";
    try {
      return new Date(date).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return "Invalid date";
    }
  };

  const formatDateShort = (date) => {
    if (!date) return "N/A";
    try {
      return new Date(date).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      });
    } catch {
      return "Invalid";
    }
  };

  const getStatusDisplay = (user) => {
    if (user.accountStatus === 'deactivated') return "Deactivated";
    if (user.accountStatus === 'suspended') return "Suspended";
    if (user.role === "driver") return user.isOnline ? "Online" : "Offline";
    if (user.role === "family") return "Active";
    if (user.role === "pending") return "Pending Setup";
    return "Active";
  };

  const getStatusColor = (user) => {
    if (user.accountStatus === 'deactivated') return "#EF4444";
    if (user.accountStatus === 'suspended') return "#F59E0B";
    if (user.role === "driver") return user.isOnline ? "#10B981" : "#6B7280";
    if (user.role === "pending") return "#F59E0B";
    return "#10B981";
  };

  const handleRefresh = () => {
    setLoading(true);
    setTimeout(() => setLoading(false), 500);
  };

  const getDeactivationInfo = (user) => {
    if (user.accountStatus === 'deactivated' && user.deactivatedAt) {
      return `Deactivated on ${formatDate(user.deactivatedAt)} by ${user.deactivatedBy || 'admin'}`;
    } else if (user.accountStatus === 'active' && user.activatedAt) {
      return `Activated on ${formatDate(user.activatedAt)} by ${user.activatedBy || 'admin'}`;
    }
    return null;
  };

  const getSetupStatus = (user) => {
    if (user.role === "pending") return "Pending Setup";
    if (!user.setupCompleted) return "Incomplete Setup";
    if (!user.profileCompleted) return "Profile Incomplete";
    return "Setup Complete";
  };

  // Navigation functions for Live Monitoring and Trip Management
  const handleLiveMonitoring = () => {
    navigate("/monitoring");
  };

  const handleTripManagement = () => {
    navigate("/trips");
  };

  // Calculate stats
  const totalUsers = users.length;
  const activeUsers = users.filter(u => u.accountStatus === 'active').length;
  const pendingSetup = users.filter(u => u.role === 'pending' || !u.setupCompleted).length;
  const driversCount = users.filter(u => u.role === 'driver').length;

  if (loading) {
    return (
      <div className="user-management-container">
        <div className="loading-container">
          <div className="loading-spinner"></div>
          <p>Loading users...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="user-management-container">
      {/* Sidebar */}
      <div className="sidebar">
        <div className="sidebar-header">
          <div className="logo-container">
            <div className="logo">🚗</div>
            <div>
              <h2>DriveMate</h2>
              <p className="sidebar-subtitle">User Management</p>
            </div>
          </div>
          <div className="connection-status">
            <span className="status-dot connected"></span>
            Live Connection
          </div>
        </div>
        
        <nav className="sidebar-nav">
          <div className="nav-section">
            <h3>MAIN MODULES</h3>
            <button className="nav-item" onClick={()=>navigate("/Dashboard")}>
              <span className="icon">📊</span>
              <span>Dashboard</span>
            </button>
            <button className="nav-item" onClick={() => navigate("/alerts")}>
              <span className="icon">🚨</span>
              <span>Alerts Dashboard</span>
            </button>
            <button className="nav-item active">
              <span className="icon">👥</span>
              <span>User Management</span>
            </button>
            <button className="nav-item" onClick={handleLiveMonitoring}>
              <span className="icon">🚗</span>
              <span>Live Monitoring</span>
            </button>
            <button className="nav-item" onClick={handleTripManagement}>
              <span className="icon">📍</span>
              <span>Trip Management</span>
            </button>
          </div>
        </nav>
        
        <div className="sidebar-footer">
          <div className="user-stats">
            <div className="stat-item">
              <span className="stat-number">{driversCount}</span>
              <span className="stat-label">Drivers</span>
            </div>
            <div className="stat-item">
              <span className="stat-number">{activeUsers}</span>
              <span className="stat-label">Active</span>
            </div>
          </div>
          <button className="refresh-btn" onClick={handleRefresh}>
            <span className="icon">🔄</span> Refresh
          </button>
        </div>
      </div>

      <div className="user-management-content">
        {/* Header */}
        <header className="user-management-header">
          <div className="header-title">
            <h1>User Management</h1>
            <p>Manage all users across the platform</p>
          </div>
          <div className="header-stats">
            <div className="stat-card">
              <div className="stat-icon">👥</div>
              <div className="stat-info">
                <h3>{totalUsers}</h3>
                <p>Total Users</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">🟢</div>
              <div className="stat-info">
                <h3>{activeUsers}</h3>
                <p>Active Accounts</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">⏳</div>
              <div className="stat-info">
                <h3>{pendingSetup}</h3>
                <p>Pending Setup</p>
              </div>
            </div>
          </div>
        </header>

        {/* Controls */}
        <div className="controls-bar">
          <div className="search-container">
            <div className="search-box">
              <span className="search-icon">🔍</span>
              <input
                type="text"
                placeholder="Search by name, email, phone, CNIC, license or vehicle..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="search-input"
              />
              {searchTerm && (
                <button 
                  className="clear-search"
                  onClick={() => setSearchTerm('')}
                  title="Clear search"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <div className="filter-container">
            <div className="filter-group">
              <label>Role</label>
              <select 
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="filter-select"
              >
                <option value="all">All Roles</option>
                {Object.values(ROLES).map(role => (
                  <option key={role.value} value={role.value}>
                    {role.icon} {role.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="filter-group">
              <label>Account Status</label>
              <select 
                value={accountStatusFilter}
                onChange={(e) => setAccountStatusFilter(e.target.value)}
                className="filter-select"
              >
                <option value="all">All Accounts</option>
                {Object.values(ACCOUNT_STATUS).map(status => (
                  <option key={status.value} value={status.value}>
                    {status.icon} {status.label}
                  </option>
                ))}
              </select>
            </div>

            <button className="add-user-btn" onClick={handleAddUser} disabled={isSaving}>
              <span className="btn-icon">+</span>
              {isSaving ? "Saving..." : "Add New User"}
            </button>
          </div>
        </div>

        {/* Users Grid */}
        <div className="users-grid-container">
          <div className="grid-header">
            <span>Users ({filteredUsers.length})</span>
            <div className="grid-actions">
              <button className="action-btn" onClick={handleRefresh} disabled={isSaving}>
                🔄 Refresh
              </button>
            </div>
          </div>

          <div className="users-grid">
            {filteredUsers.length > 0 ? (
              filteredUsers.map(user => {
                const roleInfo = getRoleInfo(user.role);
                const accountStatusInfo = getAccountStatusInfo(user.accountStatus);
                const statusDisplay = getStatusDisplay(user);
                const statusColor = getStatusColor(user);
                const deactivationInfo = getDeactivationInfo(user);
                const setupStatus = getSetupStatus(user);
                
                return (
                  <div key={user.id} className={`user-card ${user.accountStatus === 'deactivated' ? 'deactivated' : ''} ${!user.setupCompleted ? 'incomplete' : ''}`}>
                    <div className="card-header">
                      <div className="user-avatar">
                        {user.profileImage ? (
                          <img src={user.profileImage} alt={user.fullName} />
                        ) : (
                          <div 
                            className="avatar-placeholder"
                            style={{backgroundColor: roleInfo.color}}
                          >
                            {user.fullName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div 
                          className="online-indicator"
                          style={{backgroundColor: statusColor}}
                          title={statusDisplay}
                        ></div>
                      </div>
                      
                      <div className="user-main-info">
                        <h3>{user.fullName}</h3>
                        <p>{user.email}</p>
                        {user.emailVerified && (
                          <small className="verified-badge">✓ Email Verified</small>
                        )}
                        {!user.setupCompleted && (
                          <small className="setup-status">⏳ {setupStatus}</small>
                        )}
                        {deactivationInfo && (
                          <small className="deactivation-info">{deactivationInfo}</small>
                        )}
                      </div>
                      
                      <div className="status-badges">
                        <div 
                          className="account-status-badge"
                          style={{backgroundColor: accountStatusInfo.color}}
                          title={accountStatusInfo.description}
                        >
                          <span className="status-icon">{accountStatusInfo.icon}</span>
                          {accountStatusInfo.label}
                        </div>
                        <div 
                          className="role-badge"
                          style={{backgroundColor: roleInfo.color}}
                          title={roleInfo.description}
                        >
                          <span className="role-icon">{roleInfo.icon}</span>
                          {roleInfo.label}
                        </div>
                      </div>
                    </div>

                    <div className="user-details">
                      <div className="detail-item">
                        <span className="detail-label">Status</span>
                        <span 
                          className="detail-value status"
                          style={{color: statusColor}}
                        >
                          ● {statusDisplay}
                        </span>
                      </div>
                      
                      <div className="detail-item">
                        <span className="detail-label">Phone</span>
                        <span className="detail-value">{user.phone || "Not set"}</span>
                      </div>
                      
                      {user.role === 'driver' && user.vehicleType && (
                        <div className="detail-item">
                          <span className="detail-label">Vehicle</span>
                          <span className="detail-value">{user.vehicleType} {user.vehicleNumber}</span>
                        </div>
                      )}
                      
                      {/* DRIVER'S LICENSE INFORMATION - READ ONLY */}
                      {user.role === 'driver' && user.licenseNumber && (
                        <>
                          <div className="detail-item">
                            <span className="detail-label">License No.</span>
                            <span className="detail-value license-info">
                              {user.licenseNumber}
                              {user.licenseVerified && (
                                <span className="license-verified" title="License Verified"> ✓</span>
                              )}
                            </span>
                          </div>
                          
                          {user.licenseExpiry && (
                            <div className="detail-item">
                              <span className="detail-label">License Expiry</span>
                              <span className="detail-value">
                                {formatDateShort(user.licenseExpiry)}
                              </span>
                            </div>
                          )}
                          
                          {user.issuingAuthority && (
                            <div className="detail-item">
                              <span className="detail-label">Issuing Authority</span>
                              <span className="detail-value">{user.issuingAuthority}</span>
                            </div>
                          )}
                        </>
                      )}
                      
                      {user.cnic && (
                        <div className="detail-item">
                          <span className="detail-label">CNIC</span>
                          <span className="detail-value">{user.cnic}</span>
                        </div>
                      )}
                      
                      <div className="detail-item">
                        <span className="detail-label">Created</span>
                        <span className="detail-value">
                          {formatDate(user.createdAt)}
                        </span>
                      </div>
                    </div>

                    <div className="card-actions">
                      <button 
                        className="action-btn edit-btn"
                        onClick={() => handleEditUser(user)}
                        title="Edit User"
                        disabled={isSaving}
                      >
                        <span>✏️</span> Edit
                      </button>
                      
                      {user.accountStatus === 'active' ? (
                        <button 
                          className="action-btn deactivate-btn"
                          onClick={() => handleDeactivateUser(user)}
                          title="Deactivate User"
                          disabled={isSaving}
                        >
                          <span>🔴</span> Deactivate
                        </button>
                      ) : (
                        <button 
                          className="action-btn activate-btn"
                          onClick={() => handleActivateUser(user)}
                          title="Activate User"
                          disabled={isSaving}
                        >
                          <span>🟢</span> Activate
                        </button>
                      )}
                      
                      <button 
                        className="action-btn delete-btn"
                        onClick={() => handleDeleteUser(user)}
                        title="Delete User"
                        disabled={isSaving}
                      >
                        <span>🗑️</span> Delete
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="empty-state">
                <div className="empty-icon">👥</div>
                <h3>No users found</h3>
                <p>Try adjusting your search or filters</p>
                <button className="add-user-btn" onClick={handleAddUser} disabled={isSaving}>
                  {isSaving ? "Creating User..." : "Add Your First User"}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* User Modal */}
        {showUserModal && (
          <div className="modal-overlay">
            <div className="modal">
              <div className="modal-header">
                <h2>{editingUser ? 'Edit User' : 'Add New User'}</h2>
                <button className="close-btn" onClick={() => setShowUserModal(false)} disabled={isSaving}>×</button>
              </div>
              
              <div className="modal-body">
                <div className="form-row">
                  <div className="form-group">
                    <label>First Name *</label>
                    <input
                      type="text"
                      name="firstName"
                      value={userForm.firstName}
                      onChange={handleInputChange}
                      onBlur={(e) => validateField('firstName', e.target.value)}
                      placeholder="Enter first name"
                      className={formErrors.firstName ? 'error' : ''}
                      disabled={isSaving}
                    />
                    {formErrors.firstName && (
                      <span className="error-text">{formErrors.firstName}</span>
                    )}
                  </div>
                  
                  <div className="form-group">
                    <label>Last Name *</label>
                    <input
                      type="text"
                      name="lastName"
                      value={userForm.lastName}
                      onChange={handleInputChange}
                      onBlur={(e) => validateField('lastName', e.target.value)}
                      placeholder="Enter last name"
                      className={formErrors.lastName ? 'error' : ''}
                      disabled={isSaving}
                    />
                    {formErrors.lastName && (
                      <span className="error-text">{formErrors.lastName}</span>
                    )}
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Email Address *</label>
                    <input
                      type="email"
                      name="email"
                      value={userForm.email}
                      onChange={handleInputChange}
                      onBlur={(e) => validateField('email', e.target.value)}
                      placeholder="Enter email address"
                      className={formErrors.email ? 'error' : ''}
                      disabled={isSaving || editingUser}
                    />
                    {formErrors.email && (
                      <span className="error-text">{formErrors.email}</span>
                    )}
                    {editingUser && (
                      <small className="hint-text">Email cannot be changed</small>
                    )}
                  </div>
                  
                  {!editingUser && (
                    <div className="form-group">
                      <label>Password *</label>
                      <input
                        type="password"
                        name="password"
                        value={userForm.password}
                        onChange={handleInputChange}
                        onBlur={(e) => validateField('password', e.target.value)}
                        placeholder="Enter password (min 6 chars)"
                        className={formErrors.password ? 'error' : ''}
                        disabled={isSaving}
                      />
                      {formErrors.password && (
                        <span className="error-text">{formErrors.password}</span>
                      )}
                    </div>
                  )}
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Phone Number</label>
                    <input
                      type="tel"
                      name="phone"
                      value={userForm.phone}
                      onChange={handleInputChange}
                      onBlur={(e) => validateField('phone', e.target.value)}
                      placeholder="03XXXXXXXXX"
                      disabled={isSaving}
                    />
                    {formErrors.phone && (
                      <span className="error-text">{formErrors.phone}</span>
                    )}
                  </div>
                  
                  <div className="form-group">
                    <label>CNIC</label>
                    <input
                      type="text"
                      name="cnic"
                      value={userForm.cnic}
                      onChange={handleInputChange}
                      onBlur={(e) => validateField('cnic', e.target.value)}
                      placeholder="12345-1234567-1"
                      disabled={isSaving}
                    />
                    {formErrors.cnic && (
                      <span className="error-text">{formErrors.cnic}</span>
                    )}
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label>Role *</label>
                    <select 
                      name="role" 
                      value={userForm.role} 
                      onChange={handleInputChange}
                      disabled={isSaving}
                    >
                      {Object.values(ROLES).map(role => (
                        <option key={role.value} value={role.value}>
                          {role.icon} {role.label}
                        </option>
                      ))}
                    </select>
                    <small className="hint-text">
                      New users will start as "Pending" to complete setup in the app
                    </small>
                  </div>
                  
                  <div className="form-group">
                    <label>Gender</label>
                    <select 
                      name="gender" 
                      value={userForm.gender} 
                      onChange={handleInputChange}
                      disabled={isSaving}
                    >
                      <option value="">Select Gender</option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                </div>

                {userForm.role === 'driver' && (
                  <>
                    <div className="form-row">
                      <div className="form-group">
                        <label>Vehicle Type</label>
                        <select 
                          name="vehicleType" 
                          value={userForm.vehicleType} 
                          onChange={handleInputChange}
                          disabled={isSaving}
                        >
                          <option value="">Select Type</option>
                          <option value="car">Car</option>
                          <option value="motorcycle">Motorcycle</option>
                          <option value="van">Van</option>
                          <option value="truck">Truck</option>
                        </select>
                      </div>
                      
                      <div className="form-group">
                        <label>Vehicle Brand</label>
                        <select 
                          name="vehicleBrand" 
                          value={userForm.vehicleBrand} 
                          onChange={handleInputChange}
                          disabled={isSaving}
                        >
                          <option value="">Select Brand</option>
                          <option value="Honda">Honda</option>
                          <option value="Toyota">Toyota</option>
                          <option value="Suzuki">Suzuki</option>
                          <option value="KIA">KIA</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                    </div>

                    <div className="form-group">
                      <label>Vehicle Number</label>
                      <input
                        type="text"
                        name="vehicleNumber"
                        value={userForm.vehicleNumber}
                        onChange={handleInputChange}
                        placeholder="e.g., LHR-1234"
                        disabled={isSaving}
                      />
                    </div>

                    {/* DRIVER'S LICENSE INFORMATION - READ-ONLY DISPLAY */}
                    {editingUser && editingUser.licenseNumber && (
                      <div className="license-info-section">
                        <h4>Driver's License Information (Read-Only)</h4>
                        <div className="read-only-info">
                          <div className="read-only-item">
                            <label>License Number:</label>
                            <span className="read-only-value">
                              {editingUser.licenseNumber}
                              {editingUser.licenseVerified && (
                                <span className="license-verified" title="Verified"> ✓</span>
                              )}
                            </span>
                          </div>
                          {editingUser.licenseExpiry && (
                            <div className="read-only-item">
                              <label>Expiry Date:</label>
                              <span className="read-only-value">
                                {formatDateShort(editingUser.licenseExpiry)}
                              </span>
                            </div>
                          )}
                          {editingUser.issuingAuthority && (
                            <div className="read-only-item">
                              <label>Issuing Authority:</label>
                              <span className="read-only-value">{editingUser.issuingAuthority}</span>
                            </div>
                          )}
                          <small className="hint-text">
                            License information can only be updated through mobile app verification
                          </small>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {editingUser && (
                  <div className="form-group">
                    <label>Account Status</label>
                    <select 
                      name="accountStatus" 
                      value={userForm.accountStatus} 
                      onChange={handleInputChange}
                      disabled={isSaving}
                    >
                      {Object.values(ACCOUNT_STATUS).map(status => (
                        <option key={status.value} value={status.value}>
                          {status.icon} {status.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="form-group">
                  <label>Address</label>
                  <textarea
                    name="address"
                    value={userForm.address}
                    onChange={handleInputChange}
                    placeholder="Enter full address"
                    rows="3"
                    disabled={isSaving}
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button 
                  type="button"
                  className="btn-secondary" 
                  onClick={() => setShowUserModal(false)}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button 
                  type="button"
                  className="btn-primary" 
                  onClick={handleSaveUser}
                  disabled={Object.keys(formErrors).length > 0 || isSaving}
                >
                  {isSaving ? 'Saving...' : editingUser ? 'Update User' : 'Create User'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Status Modal */}
        {showStatusModal && selectedUser && (
          <div className="modal-overlay">
            <div className="modal">
              <div className="modal-header">
                <h2>
                  {statusAction === 'deactivate' ? 'Deactivate User' : 'Activate User'}
                </h2>
                <button className="close-btn" onClick={() => setShowStatusModal(false)} disabled={isSaving}>×</button>
              </div>
              
              <div className="modal-body">
                <div className="status-warning">
                  <div className="warning-icon">
                    {statusAction === 'deactivate' ? '🔴' : '🟢'}
                  </div>
                  <div>
                    <p>
                      Are you sure you want to {statusAction} <strong>{selectedUser.fullName}</strong>?
                    </p>
                    <p className="warning-text">
                      {statusAction === 'deactivate' 
                        ? "This user will be logged out immediately and will not be able to login until activated again."
                        : "This user will be able to login and use the system normally."
                      }
                    </p>
                  </div>
                </div>

                {statusAction === 'deactivate' && (
                  <div className="form-group">
                    <label>Reason for Deactivation (Optional)</label>
                    <textarea
                      placeholder="Enter reason for deactivation..."
                      rows="3"
                      value={statusReason}
                      onChange={(e) => setStatusReason(e.target.value)}
                      disabled={isSaving}
                    />
                  </div>
                )}
              </div>

              <div className="modal-footer">
                <button 
                  type="button"
                  className="btn-secondary" 
                  onClick={() => setShowStatusModal(false)}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button 
                  type="button"
                  className={statusAction === 'deactivate' ? 'btn-warning' : 'btn-success'}
                  onClick={handleUpdateAccountStatus}
                  disabled={isSaving}
                >
                  {isSaving ? 'Processing...' : statusAction === 'deactivate' ? 'Deactivate User' : 'Activate User'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete Modal */}
        {showDeleteModal && selectedUser && (
          <div className="modal-overlay">
            <div className="modal">
              <div className="modal-header">
                <h2>Confirm Deletion</h2>
                <button className="close-btn" onClick={() => setShowDeleteModal(false)} disabled={isSaving}>×</button>
              </div>
              
              <div className="modal-body">
                <div className="delete-warning">
                  <div className="warning-icon">⚠️</div>
                  <div>
                    <p>Are you sure you want to delete <strong>{selectedUser.fullName}</strong>?</p>
                    <p className="warning-text">
                      This action cannot be undone. All user data will be permanently removed.
                    </p>
                  </div>
                </div>
              </div>

              <div className="modal-footer">
                <button 
                  type="button"
                  className="btn-secondary" 
                  onClick={() => setShowDeleteModal(false)}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button 
                  type="button"
                  className="btn-danger" 
                  onClick={handleConfirmDelete}
                  disabled={isSaving}
                >
                  {isSaving ? 'Deleting...' : 'Delete User'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}