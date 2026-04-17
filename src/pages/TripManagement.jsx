import React, { useState, useEffect, useCallback, useRef } from "react";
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
  getDocs,
  where,
  limit,
  getDoc
} from "firebase/firestore";
import { db } from "../firebaseConfig";
import "./TripManagement.css";

const TRIP_STATUS = {
  ACTIVE: { value: "active", label: "Active", color: "#10B981", icon: "🟢", description: "Trip is currently in progress" },
  COMPLETED: { value: "completed", label: "Completed", color: "#3B82F6", icon: "✅", description: "Trip has been completed successfully" },
  CANCELLED: { value: "cancelled", label: "CANCELLED", color: "#6B7280", icon: "❌", description: "Trip was cancelled" },
  VIOLATION: { value: "violation", label: "Violation", color: "#EF4444", icon: "🚨", description: "Trip has safety violations" }
};

// Global cache for better performance
const GLOBAL_DRIVER_CACHE = new Map();
const CACHE_DURATION = 30 * 60 * 1000; // 30 minutes cache

export default function TripManagement() {
  const navigate = useNavigate();
  const unsubscribeRef = useRef(null);

  const [trips, setTrips] = useState([]);
  const [filteredTrips, setFilteredTrips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");
  const [selectedTrip, setSelectedTrip] = useState(null);
  const [showTripDetails, setShowTripDetails] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [tripToDelete, setTripToDelete] = useState(null);
  const [stats, setStats] = useState({
    totalTrips: 0,
    activeTrips: 0,
    completedTrips: 0,
    totalDistance: 0,
    totalViolations: 0,
    totalDuration: 0,
    totalUsers: 0
  });

  const [driverCache] = useState(new Map());
  const [uniqueUsers] = useState(new Set());
  const [lastUpdated, setLastUpdated] = useState(null);
  const [currentCollection, setCurrentCollection] = useState("trips");
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [showAllTrips, setShowAllTrips] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [allTripsData, setAllTripsData] = useState([]); // NEW: Store all trips separately

  // FIXED: Get driver data with better error handling and caching
  const getDriverData = useCallback(async (driverId) => {
    if (!driverId || driverId === "unknown") {
      return {
        name: "Unknown Driver",
        profileImage: null,
        vehicleInfo: "Unknown Vehicle",
        email: "N/A",
        phone: "N/A",
        licenseNumber: "N/A",
        rating: 0
      };
    }

    const cacheKey = driverId;
    const now = Date.now();
    
    // Check global cache first
    if (GLOBAL_DRIVER_CACHE.has(cacheKey)) {
      const cached = GLOBAL_DRIVER_CACHE.get(cacheKey);
      if (now - cached.timestamp < CACHE_DURATION) {
        return cached.data;
      }
    }

    try {
      // Try different collections for user data
      const collectionsToTry = ["users", "Users", "drivers", "Drivers", "drivers_data"];
      
      for (const collectionName of collectionsToTry) {
        try {
          const userDoc = await getDoc(doc(db, collectionName, driverId));
          if (userDoc.exists()) {
            const data = userDoc.data();
            const driverData = {
              name: data.name || data.fullName || data.username || 
                   data.displayName || data.email?.split('@')[0] || "Driver",
              profileImage: data.profileImage || data.photoURL || data.avatar || 
                          data.imageUrl || null,
              vehicleInfo: data.vehicleType || data.vehicleModel || data.vehicle || 
                         data.carModel || data.carInfo || "Unknown Vehicle",
              email: data.email || "N/A",
              phone: data.phoneNumber || data.phone || data.mobile || data.contactNumber || "N/A",
              licenseNumber: data.driverLicense || data.licenseNumber || data.license || 
                           data.licensePlate || "N/A",
              rating: data.rating || data.driverRating || data.score || 0
            };
            
            // Update cache
            GLOBAL_DRIVER_CACHE.set(cacheKey, { data: driverData, timestamp: now });
            
            return driverData;
          }
        } catch (error) {
          console.warn(`Collection ${collectionName} not accessible for driver ${driverId}`);
          continue;
        }
      }

      // If no user found, create default data
      const defaultData = {
        name: `Driver (${driverId.substring(0, 6)})`,
        profileImage: null,
        vehicleInfo: "Unknown Vehicle",
        email: "N/A",
        phone: "N/A",
        licenseNumber: "N/A",
        rating: 0
      };
      
      GLOBAL_DRIVER_CACHE.set(cacheKey, { data: defaultData, timestamp: now });
      return defaultData;
      
    } catch (error) {
      console.error("Error fetching driver data:", error);
      const errorData = {
        name: "Error Loading Driver",
        profileImage: null,
        vehicleInfo: "Unknown",
        email: "N/A",
        phone: "N/A",
        licenseNumber: "N/A",
        rating: 0
      };
      return errorData;
    }
  }, []);

  // FIXED: Process trips properly with better error handling
  const processTrips = useCallback(async (docs) => {
    if (isProcessing) return [];
    
    setIsProcessing(true);
    const processedTrips = [];
    let processedCount = 0;
    
    try {
      for (const doc of docs) {
        try {
          const data = doc.data();
          const docId = doc.id;
          
          // Get driver ID from various possible fields
          const driverId = data.driverId || data.userId || data.userID || 
                          data.driverID || data.uid || data.driverUid || "unknown";
          
          // Get driver data
          const driverData = await getDriverData(driverId);
          
          // Parse dates with better error handling
          let startTime, endTime;
          try {
            if (data.startTime?.toDate) {
              startTime = data.startTime.toDate();
            } else if (data.startTime) {
              startTime = new Date(data.startTime);
            } else if (data.createdAt?.toDate) {
              startTime = data.createdAt.toDate();
            } else if (data.createdAt) {
              startTime = new Date(data.createdAt);
            } else {
              startTime = new Date();
            }
            
            if (data.endTime?.toDate) {
              endTime = data.endTime.toDate();
            } else if (data.endTime) {
              endTime = new Date(data.endTime);
            } else {
              endTime = null;
            }
          } catch (e) {
            console.warn("Error parsing dates for trip:", docId, e);
            startTime = new Date();
            endTime = null;
          }

          // Calculate duration
          let duration = 0;
          if (data.duration) {
            duration = parseInt(data.duration) || 0;
          } else if (endTime && startTime) {
            duration = Math.floor((endTime - startTime) / 1000);
          }

          // Determine status
          let status = data.status || "active";
          if (data.isCancelled) status = "cancelled";
          if (data.violations && data.violations.length > 0) status = "violation";
          if (!endTime && status === "completed") status = "active";
          if (endTime && status === "active") status = "completed";

          // Process speed data
          const speedData = Array.isArray(data.speedData) ? data.speedData : [];
          let avgSpeed = 0;
          let maxSpeed = 0;
          
          if (data.avgSpeed) {
            avgSpeed = parseFloat(data.avgSpeed) || 0;
          } else if (speedData.length > 0) {
            const validSpeeds = speedData.filter(s => !isNaN(s));
            if (validSpeeds.length > 0) {
              avgSpeed = validSpeeds.reduce((a, b) => a + b, 0) / validSpeeds.length;
            }
          }
          
          if (data.maxSpeed) {
            maxSpeed = parseFloat(data.maxSpeed) || 0;
          } else if (speedData.length > 0) {
            const validSpeeds = speedData.filter(s => !isNaN(s));
            if (validSpeeds.length > 0) {
              maxSpeed = Math.max(...validSpeeds);
            }
          }

          // Process location data
          const currentLocation = data.currentLocation || data.currentPosition || 
                                data.location || { latitude: 0, longitude: 0 };
          const startLocation = data.startLocation || data.startPosition || currentLocation;
          const endLocation = data.endLocation || data.endPosition || currentLocation;

          const trip = {
            id: docId,
            ...data,
            ...driverData,
            driverId,
            startTime,
            endTime,
            currentLocation,
            startLocation,
            endLocation,
            routeCoordinates: data.routeCoordinates || data.path || 
                            data.coordinates || data.route || [],
            distance: parseFloat(data.distance) || 
                     parseFloat(data.totalDistance) || 
                     parseFloat(data.tripDistance) || 0,
            duration,
            avgSpeed,
            maxSpeed,
            speedData,
            violations: Array.isArray(data.violations) ? data.violations : 
                      Array.isArray(data.safetyViolations) ? data.safetyViolations : [],
            alerts: Array.isArray(data.alerts) ? data.alerts : 
                   Array.isArray(data.notifications) ? data.notifications : [],
            hardBrakes: parseInt(data.hardBrakes) || 
                       parseInt(data.harshBraking) || 
                       parseInt(data.hardBrakingCount) || 0,
            rapidAccelerations: parseInt(data.rapidAccelerations) || 
                              parseInt(data.rapidAccels) || 
                              parseInt(data.rapidAccelerationCount) || 0,
            smoothScore: parseInt(data.smoothScore) || 
                        parseInt(data.drivingScore) || 
                        parseInt(data.safetyScore) || 100,
            speedAdherence: parseInt(data.speedAdherence) || 
                           parseInt(data.speedCompliance) || 100,
            status: status,
            fuelConsumed: parseFloat(data.fuelConsumed) || 
                         parseFloat(data.fuelUsed) || 0,
            co2Emission: parseFloat(data.co2Emission) || 
                        parseFloat(data.carbonEmission) || 0,
            isOnline: data.isOnline || data.isActive || false,
            impact: data.impact || data.collision || false,
            createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : startTime
          };

          processedTrips.push(trip);
          
          // Update progress for large datasets
          processedCount++;
          if (docs.length > 20) {
            const progress = Math.floor((processedCount / docs.length) * 100);
            setLoadingProgress(progress);
          }
          
        } catch (error) {
          console.error("Error processing trip:", doc.id, error);
          // Add basic trip data even if processing fails
          processedTrips.push({
            id: doc.id,
            ...doc.data(),
            name: "Error Processing Trip",
            vehicleInfo: "Unknown",
            startTime: new Date(),
            distance: 0,
            duration: 0,
            avgSpeed: 0,
            status: "error"
          });
        }
      }
    } finally {
      setIsProcessing(false);
    }
    
    return processedTrips;
  }, [getDriverData, isProcessing]);

  // FIXED: Find and setup trip collection with better error handling
  const setupTripListener = useCallback(async () => {
    if (unsubscribeRef.current) {
      unsubscribeRef.current();
    }

    setLoading(true);
    setError(null);
    setLoadingProgress(0);
    setShowAllTrips(false);

    try {
      // First, try to find the correct collection
      const collectionsToCheck = ["trips", "Trips", "trip_logs", "TripLogs", "trip_data", "trip_records"];
      let collectionName = "trips";
      let foundCollection = false;

      for (const colName of collectionsToCheck) {
        try {
          const testQuery = query(collection(db, colName), limit(1));
          const snapshot = await getDocs(testQuery);
          if (!snapshot.empty) {
            collectionName = colName;
            foundCollection = true;
            console.log(`✅ Found trips in collection: ${colName}`);
            break;
          }
        } catch (error) {
          console.warn(`Collection ${colName} not found or inaccessible`);
          continue;
        }
      }

      if (!foundCollection) {
        setError("No trip collection found in the database. Please check if trips exist.");
        setLoading(false);
        return null;
      }

      setCurrentCollection(collectionName);

      // Setup listener for ALL trips
      const tripsQuery = query(
        collection(db, collectionName),
        orderBy("startTime", "desc")
      );

      const unsubscribe = onSnapshot(
        tripsQuery,
        async (snapshot) => {
          try {
            if (snapshot.empty) {
              console.log("No trips found in the collection");
              setTrips([]);
              setAllTripsData([]); // Clear all trips data
              setFilteredTrips([]);
              setLoading(false);
              return;
            }

            console.log(`📊 Loading ${snapshot.docs.length} trips...`);
            
            // Process all trips
            const processedTrips = await processTrips(snapshot.docs);
            
            // Update state - IMPORTANT: Store all trips in both states
            setTrips(processedTrips);
            setAllTripsData(processedTrips); // Store all trips separately
            setFilteredTrips(processedTrips); // Set filtered trips to show all initially
            setLastUpdated(new Date());

            // Calculate statistics
            const totalTrips = processedTrips.length;
            const activeTrips = processedTrips.filter(t => !t.endTime && t.status !== "cancelled").length;
            const completedTrips = processedTrips.filter(t => t.endTime && t.status === "completed").length;
            const totalDistance = processedTrips.reduce((sum, t) => sum + (t.distance || 0), 0);
            const totalViolations = processedTrips.reduce((sum, t) => sum + (t.violations?.length || 0), 0);
            const totalDuration = processedTrips.reduce((sum, t) => sum + (t.duration || 0), 0);
            
            // Get unique drivers
            const driverIds = processedTrips
              .map(t => t.driverId)
              .filter(id => id && id !== "unknown");
            const totalUsers = new Set(driverIds).size;

            setStats({
              totalTrips,
              activeTrips,
              completedTrips,
              totalDistance: parseFloat(totalDistance.toFixed(2)),
              totalViolations,
              totalDuration,
              totalUsers
            });

            console.log(`✅ Successfully loaded ${processedTrips.length} trips`);
            setLoading(false);
            setLoadingProgress(100);

          } catch (error) {
            console.error("Error processing snapshot:", error);
            setError(`Error loading trips: ${error.message}`);
            setLoading(false);
          }
        },
        (error) => {
          console.error("Firestore listener error:", error);
          setError(`Failed to connect to database: ${error.message}. Please refresh.`);
          setLoading(false);
        }
      );

      unsubscribeRef.current = unsubscribe;
      return unsubscribe;

    } catch (error) {
      console.error("Setup error:", error);
      setError(`Failed to initialize trip management: ${error.message}`);
      setLoading(false);
      return null;
    }
  }, [processTrips]);

  // Initial setup
  useEffect(() => {
    setupTripListener();

    return () => {
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
      }
    };
  }, [setupTripListener]);

  // FIXED: Handle showing all trips - Use allTripsData
  const handleShowAllTrips = () => {
    console.log("Showing ALL trips:", allTripsData.length);
    setShowAllTrips(true);
    setFilteredTrips(allTripsData); // Show all trips from allTripsData
    setSearchTerm("");
    setStatusFilter("all");
    setDateFilter("all");
  };

  // Reset filters
  const handleResetFilters = () => {
    console.log("Resetting filters");
    setShowAllTrips(false);
    applyFilters();
  };

  // FIXED: Apply filters function - Always use allTripsData as source
  const applyFilters = useCallback(() => {
    if (allTripsData.length === 0) {
      setFilteredTrips([]);
      return;
    }

    let filtered = [...allTripsData]; // Use allTripsData as source

    // Search filter
    if (searchTerm.trim()) {
      const searchLower = searchTerm.toLowerCase().trim();
      filtered = filtered.filter(trip => {
        return (
          (trip.name?.toLowerCase() || '').includes(searchLower) ||
          (trip.email?.toLowerCase() || '').includes(searchLower) ||
          (trip.vehicleInfo?.toLowerCase() || '').includes(searchLower) ||
          (trip.driverId?.toLowerCase() || '').includes(searchLower) ||
          (trip.id?.toLowerCase() || '').includes(searchLower) ||
          (trip.licenseNumber?.toLowerCase() || '').includes(searchLower)
        );
      });
    }

    // Status filter
    if (statusFilter !== "all") {
      filtered = filtered.filter(trip => {
        if (statusFilter === "active") return !trip.endTime && trip.status !== "cancelled";
        if (statusFilter === "completed") return trip.endTime && trip.status === "completed";
        if (statusFilter === "cancelled") return trip.status === "cancelled";
        if (statusFilter === "violation") return trip.violations && trip.violations.length > 0;
        return trip.status === statusFilter;
      });
    }

    // Date filter
    if (dateFilter !== "all") {
      const now = new Date();
      let startDate = new Date(now);

      switch (dateFilter) {
        case "today":
          startDate.setHours(0, 0, 0, 0);
          break;
        case "week":
          startDate.setDate(now.getDate() - 7);
          break;
        case "month":
          startDate.setMonth(now.getMonth() - 1);
          break;
        case "year":
          startDate.setFullYear(now.getFullYear() - 1);
          break;
        default:
          break;
      }

      filtered = filtered.filter(trip => {
        if (!trip.startTime) return false;
        const tripDate = new Date(trip.startTime);
        return tripDate >= startDate;
      });
    }

    setFilteredTrips(filtered);
  }, [allTripsData, searchTerm, statusFilter, dateFilter]);

  // FIXED: Filter trips - Always use allTripsData
  useEffect(() => {
    if (allTripsData.length === 0) {
      setFilteredTrips([]);
      return;
    }

    // If showAllTrips is true, show ALL trips from allTripsData
    if (showAllTrips) {
      console.log("Show all trips triggered, showing:", allTripsData.length, "trips");
      setFilteredTrips(allTripsData);
      return;
    }

    // Otherwise apply filters with debounce
    const filterTimeout = setTimeout(() => {
      applyFilters();
    }, 150);

    return () => clearTimeout(filterTimeout);
  }, [allTripsData, searchTerm, statusFilter, dateFilter, showAllTrips, applyFilters]);

  // Utility functions
  const formatDuration = useCallback((seconds) => {
    if (!seconds || isNaN(seconds)) return "0m";
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hrs > 0) return `${hrs}h ${mins}m`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  }, []);

  const formatDistance = useCallback((km) => {
    const distance = parseFloat(km || 0);
    if (isNaN(distance)) return "0 km";
    if (distance < 1) return `${(distance * 1000).toFixed(0)} m`;
    return `${distance.toFixed(2)} km`;
  }, []);

  const formatDateTime = useCallback((date) => {
    if (!date) return "N/A";
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return "Invalid Date";
      return d.toLocaleString();
    } catch {
      return "Invalid Date";
    }
  }, []);

  const formatDate = useCallback((date) => {
    if (!date) return "N/A";
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return "Invalid";
      return d.toLocaleDateString();
    } catch {
      return "Invalid";
    }
  }, []);

  const formatTime = useCallback((date) => {
    if (!date) return "N/A";
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return "Invalid";
      return d.toLocaleTimeString([], { 
        hour: '2-digit', 
        minute: '2-digit',
        hour12: true
      });
    } catch {
      return "Invalid";
    }
  }, []);

  const getTripStatusInfo = useCallback((trip) => {
    if (trip.status === "error") {
      return { value: "error", label: "Error", color: "#FF6B6B", icon: "⚠️" };
    }
    
    if (!trip.endTime && trip.status !== "cancelled") {
      return TRIP_STATUS.ACTIVE;
    }
    
    if (trip.violations && trip.violations.length > 0 && trip.status !== "cancelled") {
      return TRIP_STATUS.VIOLATION;
    }
    
    if (trip.status === "cancelled") {
      return TRIP_STATUS.CANCELLED;
    }
    
    return TRIP_STATUS[trip.status?.toUpperCase()] || TRIP_STATUS.COMPLETED;
  }, []);

  // Trip actions
  const handleViewTrip = (trip) => {
    setSelectedTrip(trip);
    setShowTripDetails(true);
  };

  const handleEndTrip = async (tripId) => {
    if (window.confirm("Are you sure you want to end this trip?")) {
      try {
        const tripRef = doc(db, currentCollection, tripId);
        await updateDoc(tripRef, {
          endTime: serverTimestamp(),
          status: "completed",
          isOnline: false,
          updatedAt: serverTimestamp()
        });
        alert("Trip ended successfully!");
      } catch (error) {
        console.error("Error ending trip:", error);
        alert(`Error: ${error.message}`);
      }
    }
  };

  const handleDeleteTrip = (trip) => {
    setTripToDelete(trip);
    setShowDeleteModal(true);
  };

  const handleConfirmDelete = async () => {
    if (!tripToDelete) return;
    
    try {
      await deleteDoc(doc(db, currentCollection, tripToDelete.id));
      alert("Trip deleted successfully!");
      setShowDeleteModal(false);
      setTripToDelete(null);
    } catch (error) {
      console.error("Error deleting trip:", error);
      alert(`Error: ${error.message}`);
    }
  };

  const handleRefresh = () => {
    setLoading(true);
    setTrips([]);
    setAllTripsData([]); // Clear all trips data
    setFilteredTrips([]);
    setLoadingProgress(0);
    setShowAllTrips(false);
    setupTripListener();
  };

  const handleExportTrips = () => {
    try {
      const tripsToExport = showAllTrips ? allTripsData : filteredTrips;
      if (tripsToExport.length === 0) {
        alert("No trips to export!");
        return;
      }

      const csvContent = "data:text/csv;charset=utf-8," 
        + "Trip ID,Driver,Vehicle,Start Time,End Time,Distance (km),Duration,Avg Speed (km/h),Max Speed (km/h),Status,Violations,Hard Brakes,Rapid Accelerations,Driver Email,Driver Phone\n"
        + tripsToExport.map(trip => {
            const statusInfo = getTripStatusInfo(trip);
            return `"${trip.id || ''}","${trip.name || ''}","${trip.vehicleInfo || ''}","${formatDateTime(trip.startTime)}","${trip.endTime ? formatDateTime(trip.endTime) : 'Active'}","${trip.distance || 0}","${formatDuration(trip.duration)}","${(trip.avgSpeed || 0).toFixed(2)}","${(trip.maxSpeed || 0).toFixed(2)}","${statusInfo.label}","${trip.violations?.length || 0}","${trip.hardBrakes || 0}","${trip.rapidAccelerations || 0}","${trip.email || ''}","${trip.phone || ''}"`;
          }).join("\n");
      
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", `${showAllTrips ? 'all_trips' : 'filtered_trips'}_${new Date().toISOString().split('T')[0]}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (error) {
      console.error("Export error:", error);
      alert(`Error exporting data: ${error.message}`);
    }
  };

  // Loading state
  if (loading && allTripsData.length === 0) {
    return (
      <div className="trip-management-container">
        <div className="loading-container">
          <div className="loading-spinner"></div>
          <p>Loading ALL trips from database...</p>
          <div className="loading-progress">
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${loadingProgress}%` }}></div>
            </div>
            <div className="progress-text">{loadingProgress}%</div>
          </div>
          <p className="loading-subtext">Fetching {currentCollection} collection...</p>
          <p className="loading-hint">This may take a moment if you have many trips</p>
        </div>
      </div>
    );
  }

  if (error && allTripsData.length === 0) {
    return (
      <div className="trip-management-container">
        <div className="error-container">
          <div className="error-icon">⚠️</div>
          <h3>Unable to Load Trips</h3>
          <p>{error}</p>
          <div className="error-actions">
            <button className="retry-btn" onClick={handleRefresh}>
              🔄 Retry Connection
            </button>
            <button className="retry-btn secondary" onClick={() => navigate("/dashboard")}>
              📊 Go to Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="trip-management-container">
      {/* Sidebar */}
      <div className="sidebar">
        <div className="sidebar-header">
          <div className="logo-container">
            <div className="logo">🚗</div>
            <div>
              <h2>DriveMate</h2>
              <p className="sidebar-subtitle">Complete Trip Management</p>
            </div>
          </div>
          <div className="connection-status">
            <span className="status-dot connected"></span>
            Live Updates
          </div>
        </div>
        
         <nav className="sidebar-nav">
          <div className="nav-section">
            <h3>MAIN MODULES</h3>
            <button className="nav-item "onClick={()=>navigate("/Dashboard")}>
              <span className="icon">📊</span>
              <span>Dashboard</span>
            </button>
           <button className="nav-item "onClick={() => navigate("/alerts")}>
              <span className="icon">🚨</span>
              <span>Alerts Dashboard</span>
            </button>
            <button className="nav-item" onClick={() => navigate("/users")}>
              <span className="icon">👥</span>
              <span>User Management</span>
            </button>
            <button className="nav-item " onClick={() => navigate("/monitoring")}>
              <span className="icon">🚗</span>
              <span>Live Monitoring</span>
            </button>
            <button className="nav-item active"> 
              <span className="icon">📍</span>
              <span>Trip Management</span>
            </button>
          </div>
        </nav>
        
        <div className="sidebar-footer">
          <div className="trip-stats">
            <div className="stat-item">
              <span className="stat-number">{stats.activeTrips}</span>
              <span className="stat-label">Active</span>
            </div>
            <div className="stat-item">
              <span className="stat-number">{stats.totalUsers}</span>
              <span className="stat-label">Drivers</span>
            </div>
            <div className="stat-item">
              <span className="stat-number">{stats.totalTrips}</span>
              <span className="stat-label">Total</span>
            </div>
          </div>
          <button className="refresh-btn" onClick={handleRefresh}>
            <span className="icon">🔄</span> Refresh All
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div class="scroll-container">
      <div className="trip-management-content">
        {/* Header */}
        <header className="trip-management-header">
          <div className="header-title">
            <h1>Complete Trip Management</h1>
            <p>
              {showAllTrips ? (
                <span className="all-trips-mode">📋 Showing ALL {allTripsData.length} trips</span>
              ) : (
                <span>Showing {filteredTrips.length} of {allTripsData.length} trips • {stats.totalUsers} drivers</span>
              )}
              • Updated: {lastUpdated ? formatTime(lastUpdated) : 'Loading...'}
            </p>
          </div>
          <div className="header-stats">
            <div className="stat-card">
              <div className="stat-icon">📍</div>
              <div className="stat-info">
                <h3>{stats.totalTrips}</h3>
                <p>Total Trips</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">🟢</div>
              <div className="stat-info">
                <h3>{stats.activeTrips}</h3>
                <p>Active Now</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">📏</div>
              <div className="stat-info">
                <h3>{formatDistance(stats.totalDistance)}</h3>
                <p>Total Distance</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">👥</div>
              <div className="stat-info">
                <h3>{stats.totalUsers}</h3>
                <p>Total Drivers</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">🚨</div>
              <div className="stat-info">
                <h3>{stats.totalViolations}</h3>
                <p>Violations</p>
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
                placeholder="Search all trips by driver name, vehicle, email, or ID..."
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  if (e.target.value) setShowAllTrips(false);
                }}
                className="search-input"
                disabled={showAllTrips}
              />
              {searchTerm && !showAllTrips && (
                <button className="clear-search" onClick={() => setSearchTerm("")}>
                  ✕ Clear
                </button>
              )}
            </div>
          </div>

          <div className="filter-container">
            <div className="filter-group">
              <label>Status Filter</label>
              <select 
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setShowAllTrips(false);
                }}
                className="filter-select"
                disabled={showAllTrips}
              >
                <option value="all">📋 All Trips</option>
                <option value="active">🟢 Active Only</option>
                <option value="completed">✅ Completed Only</option>
                <option value="cancelled">❌ Cancelled</option>
                <option value="violation">🚨 With Violations</option>
              </select>
            </div>

            <div className="filter-group">
              <label>Date Filter</label>
              <select 
                value={dateFilter}
                onChange={(e) => {
                  setDateFilter(e.target.value);
                  setShowAllTrips(false);
                }}
                className="filter-select"
                disabled={showAllTrips}
              >
                <option value="all">📅 All Time</option>
                <option value="today">📅 Today</option>
                <option value="week">📅 Last 7 Days</option>
                <option value="month">📅 Last 30 Days</option>
                <option value="year">📅 Last Year</option>
              </select>
            </div>

            {/* Show All Trips Toggle Button */}
            <div className="filter-group">
              <label>View Mode</label>
              {showAllTrips ? (
                <button 
                  className="all-trips-btn active"
                  onClick={handleResetFilters}
                  title="Click to go back to filtered view"
                >
                  <span className="btn-icon">📋</span>
                  Showing All Trips
                  <span className="all-trips-count">({allTripsData.length})</span>
                </button>
              ) : (
                <button 
                  className="all-trips-btn"
                  onClick={handleShowAllTrips}
                  title="Click to view ALL trips without filters"
                >
                  <span className="btn-icon">👁️</span>
                  Show All {allTripsData.length} Trips
                </button>
              )}
            </div>

            <button className="export-btn" onClick={handleExportTrips} disabled={filteredTrips.length === 0}>
              <span className="btn-icon">📥</span>
              Export {showAllTrips ? 'ALL' : 'Filtered'} Data
            </button>
          </div>
        </div>

        {/* Trips Table */}
        <div className="trips-table-container">
          <div className="table-header">
            <span>
              {showAllTrips ? (
                <span className="all-trips-header">
                  📋 Complete Trip List - ALL {allTripsData.length} Trips 
                  <span className="mode-badge">ALL TRIPS MODE</span>
                </span>
              ) : (
                `Trip List (${filteredTrips.length} of ${allTripsData.length} trips shown)`
              )}
            </span>
            <div className="table-actions">
              {showAllTrips && (
                <button 
                  className="action-btn reset-btn"
                  onClick={handleResetFilters}
                >
                  ↩️ Back to Filters
                </button>
              )}
              <button className="action-btn" onClick={handleRefresh}>
                🔄 Refresh All
              </button>
              <span className="data-info">
                Collection: <strong>{currentCollection}</strong> • 
                {showAllTrips ? ' 📋 Showing ALL trips' : ' 🔍 Filtered view'}
              </span>
            </div>
          </div>

          <div className="trips-table">
            {filteredTrips.length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th>Driver Information</th>
                    <th>Trip Details</th>
                    <th>Performance</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTrips.map(trip => {
                    const statusInfo = getTripStatusInfo(trip);
                    return (
                      <tr key={trip.id} className={`trip-row ${trip.status}`}>
                        <td>
                          <div className="driver-info">
                            <div className="driver-avatar">
                              {trip.profileImage ? (
                                <img src={trip.profileImage} alt={trip.name} 
                                  onError={(e) => {
                                    e.target.style.display = 'none';
                                    const placeholder = e.target.nextElementSibling;
                                    if (placeholder) placeholder.style.display = 'flex';
                                  }} />
                              ) : null}
                              <div className="avatar-placeholder" 
                                style={{ display: trip.profileImage ? 'none' : 'flex' }}>
                                {trip.name?.charAt(0)?.toUpperCase() || '?'}
                              </div>
                            </div>
                            <div className="driver-details">
                              <div className="driver-name">{trip.name}</div>
                              <div className="vehicle-info">{trip.vehicleInfo}</div>
                              <div className="driver-email">{trip.email}</div>
                              <div className="driver-id">ID: {trip.driverId?.substring(0, 8) || 'N/A'}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="trip-details">
                            <div><strong>Start:</strong> {formatDateTime(trip.startTime)}</div>
                            <div><strong>End:</strong> {trip.endTime ? formatDateTime(trip.endTime) : 'Still Active'}</div>
                            <div><strong>Duration:</strong> {formatDuration(trip.duration)}</div>
                            <div><strong>Distance:</strong> {formatDistance(trip.distance)}</div>
                          </div>
                        </td>
                        <td>
                          <div className="performance-details">
                            <div><strong>Avg Speed:</strong> {(trip.avgSpeed || 0).toFixed(1)} km/h</div>
                            <div><strong>Max Speed:</strong> {(trip.maxSpeed || 0).toFixed(1)} km/h</div>
                            <div><strong>Violations:</strong> {trip.violations?.length || 0}</div>
                            <div><strong>Safety Score:</strong> {trip.smoothScore || 0}/100</div>
                          </div>
                        </td>
                        <td>
                          <span 
                            className="status-badge"
                            style={{ backgroundColor: statusInfo.color }}
                          >
                            {statusInfo.icon} {statusInfo.label}
                          </span>
                          {!trip.endTime && trip.status !== "cancelled" && (
                            <div className="live-indicator">● Live</div>
                          )}
                        </td>
                        <td>
                          <div className="action-buttons">
                            <button 
                              className="action-btn view-btn"
                              onClick={() => handleViewTrip(trip)}
                              title="View complete trip details"
                            >
                              👁️ View
                            </button>
                            {!trip.endTime && trip.status !== "cancelled" && (
                              <button 
                                className="action-btn end-btn"
                                onClick={() => handleEndTrip(trip.id)}
                                title="End this trip"
                              >
                                ⏹️ End
                              </button>
                            )}
                            <button 
                              className="action-btn delete-btn"
                              onClick={() => handleDeleteTrip(trip)}
                              title="Delete trip permanently"
                            >
                              🗑️ Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="empty-state">
                <div className="empty-icon">📍</div>
                <h3>No trips found</h3>
                <p>{allTripsData.length === 0 ? "No trips in the database" : "Try adjusting your filters or search term"}</p>
                <div className="empty-state-actions">
                  {allTripsData.length > 0 && (
                    <>
                      <button className="clear-filters-btn" onClick={() => {
                        setSearchTerm("");
                        setStatusFilter("all");
                        setDateFilter("all");
                        setShowAllTrips(false);
                      }}>
                        Clear All Filters
                      </button>
                      <button className="show-all-btn" onClick={handleShowAllTrips}>
                        👁️ Show All {allTripsData.length} Trips
                      </button>
                    </>
                  )}
                  {allTripsData.length === 0 && (
                    <button className="retry-btn" onClick={handleRefresh}>
                      🔄 Retry Loading
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Trip Details Modal */}
        {showTripDetails && selectedTrip && (
          <div className="modal-overlay">
            <div className="modal large-modal">
              <div className="modal-header">
                <h2>Complete Trip Details</h2>
                <button className="close-btn" onClick={() => setShowTripDetails(false)}>×</button>
              </div>
              
              <div className="modal-body">
                <div className="detail-sections">
                  <div className="detail-section">
                    <h3>👤 Driver Information</h3>
                    <div className="driver-details-grid">
                      <div className="driver-avatar-large">
                        {selectedTrip.profileImage ? (
                          <img src={selectedTrip.profileImage} alt={selectedTrip.name} 
                            onError={(e) => {
                              e.target.style.display = 'none';
                              e.target.nextElementSibling.style.display = 'flex';
                            }} />
                        ) : null}
                        <div className="avatar-placeholder-large"
                          style={{ display: selectedTrip.profileImage ? 'none' : 'flex' }}>
                          {selectedTrip.name?.charAt(0)?.toUpperCase() || '?'}
                        </div>
                      </div>
                      <div className="driver-info-grid">
                        <div><strong>Name:</strong> {selectedTrip.name}</div>
                        <div><strong>Vehicle:</strong> {selectedTrip.vehicleInfo}</div>
                        <div><strong>Email:</strong> {selectedTrip.email}</div>
                        <div><strong>Phone:</strong> {selectedTrip.phone}</div>
                        <div><strong>Driver ID:</strong> {selectedTrip.driverId}</div>
                        <div><strong>License:</strong> {selectedTrip.licenseNumber}</div>
                      </div>
                    </div>
                  </div>

                  <div className="detail-section">
                    <h3>📍 Trip Information</h3>
                    <div className="info-grid">
                      <div className="info-item">
                        <label>Start Time</label>
                        <span>{formatDateTime(selectedTrip.startTime)}</span>
                      </div>
                      <div className="info-item">
                        <label>End Time</label>
                        <span>{selectedTrip.endTime ? formatDateTime(selectedTrip.endTime) : 'Still Active'}</span>
                      </div>
                      <div className="info-item">
                        <label>Duration</label>
                        <span>{formatDuration(selectedTrip.duration)}</span>
                      </div>
                      <div className="info-item">
                        <label>Distance</label>
                        <span>{formatDistance(selectedTrip.distance)}</span>
                      </div>
                      <div className="info-item">
                        <label>Trip ID</label>
                        <span className="trip-id">{selectedTrip.id}</span>
                      </div>
                      <div className="info-item">
                        <label>Status</label>
                        <span className="status-badge" 
                          style={{ backgroundColor: getTripStatusInfo(selectedTrip).color }}>
                          {getTripStatusInfo(selectedTrip).icon} {getTripStatusInfo(selectedTrip).label}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="detail-section">
                    <h3>🚗 Performance Metrics</h3>
                    <div className="metrics-grid">
                      <div className="metric-item">
                        <label>Average Speed</label>
                        <span>{(selectedTrip.avgSpeed || 0).toFixed(1)} km/h</span>
                      </div>
                      <div className="metric-item">
                        <label>Maximum Speed</label>
                        <span>{(selectedTrip.maxSpeed || 0).toFixed(1)} km/h</span>
                      </div>
                      <div className="metric-item">
                        <label>Smooth Driving Score</label>
                        <span>{selectedTrip.smoothScore || 0}/100</span>
                      </div>
                      <div className="metric-item">
                        <label>Speed Adherence</label>
                        <span>{selectedTrip.speedAdherence || 100}%</span>
                      </div>
                    </div>
                  </div>

                  {selectedTrip.violations && selectedTrip.violations.length > 0 && (
                    <div className="detail-section">
                      <h3>🚨 Safety Violations</h3>
                      <div className="violations-list">
                        {selectedTrip.violations.map((violation, index) => (
                          <div key={index} className="violation-item">
                            {violation}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="detail-section">
                    <h3>📊 Additional Information</h3>
                    <div className="additional-info">
                      <div><strong>Hard Brakes:</strong> {selectedTrip.hardBrakes || 0}</div>
                      <div><strong>Rapid Accelerations:</strong> {selectedTrip.rapidAccelerations || 0}</div>
                      <div><strong>Fuel Consumed:</strong> {selectedTrip.fuelConsumed || 0} L</div>
                      <div><strong>CO₂ Emission:</strong> {selectedTrip.co2Emission || 0} kg</div>
                      <div><strong>Online Status:</strong> {selectedTrip.isOnline ? '🟢 Online' : '🔴 Offline'}</div>
                      <div><strong>Impact Detected:</strong> {selectedTrip.impact ? 'Yes' : 'No'}</div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="modal-footer">
                <button className="btn-secondary" onClick={() => setShowTripDetails(false)}>
                  Close
                </button>
                <button className="btn-info" onClick={() => {
                  navigator.clipboard.writeText(JSON.stringify(selectedTrip, null, 2));
                  alert('Trip data copied to clipboard!');
                }}>
                  📋 Copy Data
                </button>
                {!selectedTrip.endTime && selectedTrip.status !== "cancelled" && (
                  <button className="btn-primary" onClick={() => {
                    handleEndTrip(selectedTrip.id);
                    setShowTripDetails(false);
                  }}>
                    ⏹️ End Trip
                  </button>
                )}
                <button className="btn-danger" onClick={() => {
                  setShowTripDetails(false);
                  handleDeleteTrip(selectedTrip);
                }}>
                  🗑️ Delete Trip
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete Modal */}
        {showDeleteModal && tripToDelete && (
          <div className="modal-overlay">
            <div className="modal">
              <div className="modal-header">
                <h2>Confirm Deletion</h2>
                <button className="close-btn" onClick={() => setShowDeleteModal(false)}>×</button>
              </div>
              
              <div className="modal-body">
                <div className="delete-warning">
                  <div className="warning-icon">🗑️</div>
                  <div>
                    <p>Are you sure you want to delete this trip permanently?</p>
                    <div className="trip-delete-details">
                      <p><strong>Driver:</strong> {tripToDelete.name}</p>
                      <p><strong>Date:</strong> {formatDate(tripToDelete.startTime)}</p>
                      <p><strong>Distance:</strong> {formatDistance(tripToDelete.distance)}</p>
                      <p><strong>Trip ID:</strong> {tripToDelete.id.substring(0, 12)}...</p>
                    </div>
                    <p className="warning-text">⚠️ This action cannot be undone.</p>
                  </div>
                </div>
              </div>

              <div className="modal-footer">
                <button className="btn-secondary" onClick={() => setShowDeleteModal(false)}>
                  Cancel
                </button>
                <button className="btn-danger" onClick={handleConfirmDelete}>
                  🗑️ Delete Permanently
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="footer-stats">
          <div className="data-summary">
            <h4>System Summary</h4>
            <div className="summary-grid">
              <div className="summary-item">
                <span className="summary-label">Total Trips in Database:</span>
                <span className="summary-value">{stats.totalTrips}</span>
              </div>
              <div className="summary-item">
                <span className="summary-label">Active Trips:</span>
                <span className="summary-value">{stats.activeTrips}</span>
              </div>
              <div className="summary-item">
                <span className="summary-label">Total Distance Covered:</span>
                <span className="summary-value">{formatDistance(stats.totalDistance)}</span>
              </div>
              <div className="summary-item">
                <span className="summary-label">Total Duration:</span>
                <span className="summary-value">{formatDuration(stats.totalDuration)}</span>
              </div>
              <div className="summary-item">
                <span className="summary-label">Unique Drivers:</span>
                <span className="summary-value">{stats.totalUsers}</span>
              </div>
              <div className="summary-item">
                <span className="summary-label">Total Violations:</span>
                <span className="summary-value">{stats.totalViolations}</span>
              </div>
            </div>
          </div>
          <div className="last-updated">
            {showAllTrips ? (
              <span className="all-trips-mode-indicator">📋 ALL TRIPS MODE</span>
            ) : (
              <span>🔍 FILTERED VIEW</span>
            )}
            • Updated: {lastUpdated ? formatTime(lastUpdated) : 'Loading...'} • 
            Collection: <strong>{currentCollection}</strong> • 
            Showing: <strong>{filteredTrips.length}</strong> of <strong>{allTripsData.length}</strong> trips
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}