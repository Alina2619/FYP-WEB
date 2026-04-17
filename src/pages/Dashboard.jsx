import React, { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  where,
  doc,
  getDoc,
  deleteDoc,
  limit,
  Timestamp
} from "firebase/firestore";
import { db } from "../firebaseConfig";
import "./Dashboard.css";

export default function Dashboard() {
  const navigate = useNavigate();

  const [stats, setStats] = useState({
    totalUsers: 0,
    totalDrivers: 0,
    totalFamilies: 0,
    activeDrivers: 0,
    ongoingTrips: 0,
    todayAlerts: 0,
    totalTrips: 0,
    totalDistance: 0,
    pendingVerifications: 0,
  });

  const [recentTrips, setRecentTrips] = useState([]);
  const [recentAlerts, setRecentAlerts] = useState([]);
  const [activeDrivers, setActiveDrivers] = useState([]);
  const [pendingApplications, setPendingApplications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdate, setLastUpdate] = useState(new Date());
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [itemToDelete, setItemToDelete] = useState(null);
  const [deleteType, setDeleteType] = useState('');
  const [connectionStatus, setConnectionStatus] = useState("connecting");
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Refs for cleanup
  const unsubscribeRefs = useRef([]);
  const listenersSetupRef = useRef(false);

  // Driver cache for performance
  const [driverCache] = useState(new Map());
  const driverCacheTimestamp = useRef(new Map());

  // Handle window resize for responsiveness
  useEffect(() => {
    const handleResize = () => {
      setWindowWidth(window.innerWidth);
      setSidebarCollapsed(window.innerWidth < 768);
    };

    window.addEventListener('resize', handleResize);
    handleResize(); // Set initial value

    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Cache management
  const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

  // Get driver data - INTEGRATED with UserManagement/AlertsScreen structure
  const getDriverData = useCallback(async (driverId) => {
    if (!driverId || driverId === "unknown" || driverId === "null" || driverId === "undefined") {
      return {
        name: "Unknown Driver",
        profileImage: null,
        vehicleInfo: "Unknown Vehicle",
        licenseNumber: "N/A",
        email: "N/A",
        phone: "N/A",
        isOnline: false,
        role: "unknown"
      };
    }

    // Check cache first
    if (driverCache.has(driverId) && 
        driverCacheTimestamp.current.get(driverId) > Date.now() - CACHE_DURATION) {
      return driverCache.get(driverId);
    }

    try {
      // Try multiple collections (same as AlertsScreen/LiveMonitoring)
      const collectionsToTry = ["users", "Users", "drivers", "Drivers", "drivers_data"];
      
      for (const collectionName of collectionsToTry) {
        try {
          const userDoc = await getDoc(doc(db, collectionName, driverId));
          if (userDoc.exists()) {
            const data = userDoc.data();
            
            // Extract name using same logic as other screens
            let name = "Unknown Driver";
            if (data.name) name = data.name;
            else if (data.fullName) name = data.fullName;
            else if (data.firstName || data.lastName) {
              name = `${data.firstName || ''} ${data.lastName || ''}`.trim();
            }
            else if (data.email) name = data.email.split('@')[0];
            else name = `Driver ${driverId.substring(0, 6)}`;
            
            const driverData = {
              name: name,
              profileImage: data.profileImage || data.photoURL || data.profileImageUrl || null,
              vehicleInfo: data.vehicleType || data.vehicleModel || data.vehicle || 
                         data.carModel || data.carInfo || data.vehicleNumber || "Unknown Vehicle",
              licenseNumber: data.driverLicense || data.licenseNumber || 
                           data.license || data.licensePlate || "N/A",
              email: data.email || "N/A",
              phone: data.phoneNumber || data.phone || data.mobile || data.contactNumber || "N/A",
              isOnline: data.isOnline || false,
              role: data.role || data.userType || "driver",
              lastSeen: data.lastSeen || null
            };
            
            driverCache.set(driverId, driverData);
            driverCacheTimestamp.current.set(driverId, Date.now());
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
        licenseNumber: "N/A",
        email: "N/A",
        phone: "N/A",
        isOnline: false,
        role: "driver"
      };
      
      driverCache.set(driverId, defaultData);
      driverCacheTimestamp.current.set(driverId, Date.now());
      return defaultData;
      
    } catch (error) {
      console.error("Error fetching driver data:", error);
      return {
        name: "Error Loading Driver",
        profileImage: null,
        vehicleInfo: "Unknown",
        licenseNumber: "N/A",
        email: "N/A",
        phone: "N/A",
        isOnline: false,
        role: "unknown"
      };
    }
  }, [driverCache]);

  // Setup real-time listeners - INTEGRATED with TripManagement/AlertsScreen
  const setupRealTimeListeners = useCallback(() => {
    if (listenersSetupRef.current) {
      console.log("🔄 Listeners already setup, skipping...");
      return;
    }

    console.log("🚀 Setting up Dashboard real-time listeners...");
    setConnectionStatus("connecting");
    listenersSetupRef.current = true;

    // Clean up previous listeners
    unsubscribeRefs.current.forEach(unsubscribe => {
      if (unsubscribe && typeof unsubscribe === "function") {
        unsubscribe();
      }
    });
    unsubscribeRefs.current = [];

    let listenersCompleted = 0;
    const totalListeners = 4; // Users, Trips, Alerts, Pending

    const checkAllListenersReady = () => {
      listenersCompleted++;
      console.log(`Dashboard listeners ready: ${listenersCompleted}/${totalListeners}`);
      
      if (listenersCompleted >= totalListeners) {
        setConnectionStatus("connected");
        setLoading(false);
        setLastUpdate(new Date());
      }
    };

    try {
      // 1. USERS LISTENER - INTEGRATED with UserManagement
      const usersQuery = query(collection(db, "users"));
      
      const unsubscribeUsers = onSnapshot(
        usersQuery,
        async (snapshot) => {
          try {
            const usersData = snapshot.docs.map(doc => {
              const data = doc.data();
              const docId = doc.id;
              
              // Consistent with UserManagement
              let userRole = "pending";
              if (data.role === "driver" || data.role === "family") {
                userRole = data.role;
              } else if (data.userType === "driver" || data.userType === "family") {
                userRole = data.userType;
              } else if (data.driverProfile) {
                userRole = "driver";
              }
              
              const firstName = data.firstName || data.driverProfile?.firstName || "";
              const lastName = data.lastName || data.driverProfile?.lastName || "";
              let fullName = data.fullName || "";
              
              if (!fullName && (firstName || lastName)) {
                fullName = `${firstName} ${lastName}`.trim();
              } else if (!fullName && data.name) {
                fullName = data.name;
              } else if (!fullName && data.email) {
                fullName = data.email.split('@')[0];
              } else if (!fullName) {
                fullName = "Unknown User";
              }
              
              // Get online status from multiple possible fields
              const isOnline = data.isOnline || 
                              data.online === true || 
                              data.status === "online" ||
                              (data.lastSeen && new Date() - (data.lastSeen?.toDate?.() || 0) < 5 * 60 * 1000) ||
                              false;
              
              return {
                id: docId,
                uid: data.uid || docId,
                fullName: fullName,
                email: data.email || "",
                role: userRole,
                userType: userRole,
                phone: data.phone || data.driverProfile?.phone || "",
                isOnline: isOnline,
                accountStatus: data.accountStatus || "active",
                createdAt: data.createdAt?.toDate?.() || new Date(),
                vehicleInfo: data.vehicleType || data.driverProfile?.vehicleType || "",
                driverProfile: data.driverProfile || null,
                lastSeen: data.lastSeen
              };
            });

            const totalUsers = usersData.length;
            const totalDrivers = usersData.filter(u => u.role === "driver").length;
            const totalFamilies = usersData.filter(u => u.role === "family").length;
            
            // Improved active drivers calculation
            const activeDriversCount = usersData.filter(u => {
              if (u.role !== "driver") return false;
              if (u.accountStatus !== "active") return false;
              
              // Check online status
              if (u.isOnline) return true;
              
              // Check last seen (within last 5 minutes)
              if (u.lastSeen) {
                try {
                  const lastSeenTime = u.lastSeen?.toDate ? u.lastSeen.toDate() : new Date(u.lastSeen);
                  const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000);
                  if (lastSeenTime > fiveMinsAgo) return true;
                } catch (e) {
                  console.warn("Error parsing lastSeen:", e);
                }
              }
              
              return false;
            }).length;

            // Get active drivers for display
            const activeDriversList = usersData
              .filter(u => {
                if (u.role !== "driver") return false;
                if (u.accountStatus !== "active") return false;
                
                if (u.isOnline) return true;
                
                if (u.lastSeen) {
                  try {
                    const lastSeenTime = u.lastSeen?.toDate ? u.lastSeen.toDate() : new Date(u.lastSeen);
                    const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000);
                    if (lastSeenTime > fiveMinsAgo) return true;
                  } catch (e) {}
                }
                
                return false;
              })
              .slice(0, 5);

            const activeDriversDisplay = await Promise.all(
              activeDriversList.map(async (drv) => {
                const driverData = await getDriverData(drv.id);
                return {
                  id: drv.id,
                  name: driverData.name,
                  email: drv.email,
                  profileImage: driverData.profileImage,
                  vehicle: driverData.vehicleInfo,
                  isOnline: true,
                  role: drv.role,
                  lastSeen: drv.lastSeen
                };
              })
            );

            setStats(prev => ({
              ...prev,
              totalUsers,
              totalDrivers,
              totalFamilies,
              activeDrivers: activeDriversCount
            }));

            setActiveDrivers(activeDriversDisplay);
            checkAllListenersReady();

          } catch (error) {
            console.error("Error processing users:", error);
            checkAllListenersReady();
          }
        },
        (error) => {
          console.error("Users listener error:", error.message);
          checkAllListenersReady();
        }
      );

      unsubscribeRefs.current.push(unsubscribeUsers);

      // 2. TRIPS LISTENER - INTEGRATED with TripManagement
      const findTripsCollection = async () => {
        const collectionsToCheck = ["trips", "Trips", "trip_logs", "TripLogs", "trip_data", "trip_records", "trip_history"];
        for (const colName of collectionsToCheck) {
          try {
            const testQuery = query(collection(db, colName), limit(1));
            const snapshot = await getDocs(testQuery);
            if (!snapshot.empty) {
              console.log(`✅ Found trips in collection: ${colName}`);
              return colName;
            }
          } catch (error) {
            continue;
          }
        }
        console.warn("⚠️ No trips collection found, using 'trips' as default");
        return "trips"; // default
      };

      findTripsCollection().then(tripsCollectionName => {
        try {
          const tripsQuery = query(
            collection(db, tripsCollectionName),
            orderBy("startTime", "desc"),
            limit(100)
          );

          const unsubscribeTrips = onSnapshot(
            tripsQuery,
            async (snapshot) => {
              try {
                const tripsData = snapshot.docs.map(doc => ({
                  id: doc.id,
                  ...doc.data()
                }));

                const totalTrips = tripsData.length;
                
                // Calculate ongoing trips more accurately
                const ongoingTrips = tripsData.filter(trip => {
                  // If no end time, consider it ongoing
                  if (!trip.endTime) return true;
                  
                  try {
                    const endTime = trip.endTime?.toDate ? trip.endTime.toDate() : new Date(trip.endTime);
                    const now = new Date();
                    
                    // If end time is in the future or within last 10 minutes (maybe just ended)
                    if (endTime > now) return true;
                    
                    // If ended within last 10 minutes, still show as "recently active"
                    const tenMinsAgo = new Date(now - 10 * 60 * 1000);
                    if (endTime > tenMinsAgo) return true;
                    
                  } catch (e) {
                    // If can't parse date, assume not ongoing
                  }
                  
                  return false;
                }).length;

                const totalDistance = tripsData.reduce((acc, trip) => {
                  const distance = parseFloat(trip.distance) || 
                                  parseFloat(trip.tripDistance) || 
                                  parseFloat(trip.totalDistance) || 0;
                  return acc + distance;
                }, 0);

                // Process recent trips (max 5)
                const recentTripsData = await Promise.all(
                  tripsData.slice(0, 5).map(async (trip) => {
                    try {
                      const driverData = await getDriverData(trip.driverId || trip.userId || trip.driverUid);
                      
                      let status = "completed";
                      if (!trip.endTime) {
                        status = "active";
                      } else {
                        try {
                          const end = trip.endTime?.toDate ? trip.endTime.toDate() : new Date(trip.endTime);
                          const now = new Date();
                          const tenMinsAgo = new Date(now - 10 * 60 * 1000);
                          
                          if (end > now) {
                            status = "active";
                          } else if (end > tenMinsAgo) {
                            status = "recent";
                          } else {
                            status = "completed";
                          }
                        } catch (e) {
                          console.error("Error parsing endTime:", e);
                        }
                      }

                      // Calculate behavioral insights
                      let hardBrakes = 0, rapidAccelerations = 0, smoothScore = 100;
                      
                      if (trip.speedData && Array.isArray(trip.speedData)) {
                        const speeds = trip.speedData.filter(s => s > 0 && s < 200);
                        if (speeds.length >= 2) {
                          let jerkiness = 0;
                          for (let i = 1; i < speeds.length; i++) {
                            const speedDiff = speeds[i] - speeds[i - 1];
                            if (speedDiff < -12) hardBrakes++;
                            if (speedDiff > 8) rapidAccelerations++;
                            jerkiness += Math.abs(speedDiff);
                          }
                          const avgJerkiness = jerkiness / (speeds.length - 1);
                          smoothScore = Math.max(0, Math.min(100, Math.round(100 - (avgJerkiness * 1.5))));
                        }
                      }

                      return {
                        id: trip.id,
                        driverName: driverData.name,
                        driverProfilePic: driverData.profileImage,
                        distance: parseFloat(trip.distance) || parseFloat(trip.tripDistance) || 0,
                        duration: parseInt(trip.duration) || parseInt(trip.tripDuration) || 0,
                        avgSpeed: parseFloat(trip.avgSpeed) || parseFloat(trip.averageSpeed) || 0,
                        startTime: trip.startTime || trip.tripStart || trip.start,
                        endTime: trip.endTime || trip.tripEnd || trip.end,
                        status,
                        hardBrakes,
                        rapidAccelerations,
                        smoothScore,
                        driverId: trip.driverId || trip.userId || trip.driverUid
                      };
                    } catch (error) {
                      console.error("Error processing trip:", trip.id, error);
                      return null;
                    }
                  })
                );

                setStats(prev => ({
                  ...prev,
                  ongoingTrips,
                  totalTrips,
                  totalDistance: parseFloat(totalDistance.toFixed(3))
                }));

                setRecentTrips(recentTripsData.filter(trip => trip !== null));
                checkAllListenersReady();

              } catch (error) {
                console.error("Error processing trips:", error);
                checkAllListenersReady();
              }
            },
            (error) => {
              console.error("Trips listener error:", error.message);
              checkAllListenersReady();
            }
          );

          unsubscribeRefs.current.push(unsubscribeTrips);
        } catch (error) {
          console.error("Error setting up trips listener:", error);
          checkAllListenersReady();
        }
      }).catch(error => {
        console.error("Error finding trips collection:", error);
        checkAllListenersReady();
      });

      // 3. ALERTS LISTENER - IMPROVED AND ROBUST
      const setupAlertsListener = () => {
        const collectionsToTry = [
          { name: "alerts", timestampField: "timestamp" },
          { name: "accidents", timestampField: "timestamp" },
          { name: "emergencies", timestampField: "timestamp" },
          { name: "safety_alerts", timestampField: "createdAt" },
          { name: "alert_logs", timestampField: "loggedAt" },
          { name: "notifications", timestampField: "sentAt" }
        ];
        
        let alertsFound = false;
        
        collectionsToTry.forEach(({ name, timestampField }) => {
          try {
            const alertsQuery = query(
              collection(db, name),
              orderBy(timestampField, "desc"),
              limit(50)
            );

            const unsubscribeAlerts = onSnapshot(
              alertsQuery,
              async (snapshot) => {
                try {
                  if (snapshot.empty) return;
                  
                  const alertsData = snapshot.docs.map(doc => ({
                    id: doc.id,
                    ...doc.data(),
                    collection: name,
                    timestamp: doc.data()[timestampField]
                  }));

                  // Today's alerts count
                  const today = new Date();
                  today.setHours(0, 0, 0, 0);
                  const todayAlertsCount = alertsData.filter(alert => {
                    try {
                      let alertDate;
                      if (alert.timestamp?.toDate) {
                        alertDate = alert.timestamp.toDate();
                      } else if (alert.timestamp) {
                        alertDate = new Date(alert.timestamp);
                      } else {
                        return false;
                      }
                      alertDate.setHours(0, 0, 0, 0);
                      return alertDate.getTime() === today.getTime();
                    } catch {
                      return false;
                    }
                  }).length;

                  // Process recent alerts (max 5)
                  const recentAlertsData = await Promise.all(
                    alertsData.slice(0, 5).map(async (alert) => {
                      const driverId = alert.userId || alert.userUid || alert.driverId || 
                                     alert.driverUid || alert.uid || alert.driver;
                      const driverData = await getDriverData(driverId);
                      
                      // Determine severity
                      let severity = alert.severity || "medium";
                      const gForce = parseFloat(alert.gForce) || parseFloat(alert.impactForce) || 0;
                      
                      if (!alert.severity) {
                        if (gForce > 4 || alert.userResponse === "no_response") {
                          severity = "critical";
                        } else if (gForce > 2.5) {
                          severity = "high";
                        } else if (gForce > 1.5) {
                          severity = "medium";
                        } else {
                          severity = "low";
                        }
                      }

                      // Determine type
                      let type = alert.type || alert.alertType || "alert";
                      if (alert.impactDetected || (gForce > 3.5)) type = "accident";
                      if (alert.userResponse === "no_response") type = "emergency";
                      if (alert.speed && alert.speed > 85) type = "speeding";
                      if (alert.geofenceViolation) type = "geofence";
                      if (alert.harshBraking) type = "harsh_braking";
                      if (alert.rapidAcceleration) type = "rapid_acceleration";
                      if (alert.harshTurn) type = "harsh_turn";

                      return {
                        id: alert.id,
                        type: type,
                        severity: severity,
                        driverId: driverId,
                        driverName: driverData.name,
                        driverProfilePic: driverData.profileImage,
                        gForce: gForce,
                        speed: parseFloat(alert.speed) || 0,
                        timestamp: alert.timestamp,
                        response: alert.userResponse || "pending",
                        collection: name,
                        message: alert.message || alert.alertMessage || `${type} alert for ${driverData.name}`
                      };
                    })
                  );

                  setStats(prev => ({
                    ...prev,
                    todayAlerts: prev.todayAlerts + todayAlertsCount
                  }));

                  setRecentAlerts(prev => {
                    // Combine with existing alerts, remove duplicates
                    const combined = [...recentAlertsData, ...prev];
                    const unique = combined.filter((alert, index, self) =>
                      index === self.findIndex(a => a.id === alert.id)
                    );
                    return unique.slice(0, 5);
                  });
                  
                  if (!alertsFound) {
                    alertsFound = true;
                    checkAllListenersReady();
                  }

                } catch (error) {
                  console.error(`Error processing alerts from ${name}:`, error);
                }
              },
              (error) => {
                console.warn(`Alerts listener for ${name} error:`, error.message);
              }
            );

            unsubscribeRefs.current.push(unsubscribeAlerts);
          } catch (error) {
            console.warn(`Could not setup listener for ${name}:`, error.message);
          }
        });
        
        // If no alert collections found, still mark as ready
        setTimeout(() => {
          if (!alertsFound) {
            console.warn("No alert collections found");
            checkAllListenersReady();
          }
        }, 3000);
      };

      setupAlertsListener();

      // 4. PENDING VERIFICATIONS LISTENER
      try {
        const pendingQuery = query(
          collection(db, "pending_verifications"),
          where("status", "==", "pending"),
          orderBy("submittedAt", "desc"),
          limit(10)
        );

        const unsubscribePending = onSnapshot(
          pendingQuery,
          (snapshot) => {
            try {
              const pendingData = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
                submittedAt: doc.data().submittedAt || Timestamp.now()
              }));

              setStats(prev => ({
                ...prev,
                pendingVerifications: pendingData.length
              }));

              setPendingApplications(pendingData);
              checkAllListenersReady();

            } catch (error) {
              console.error("Error processing pending verifications:", error);
              checkAllListenersReady();
            }
          },
          (error) => {
            console.error("Pending verifications listener error:", error.message);
            checkAllListenersReady();
          }
        );

        unsubscribeRefs.current.push(unsubscribePending);
      } catch (error) {
        console.error("Error setting up pending verifications:", error);
        checkAllListenersReady();
      }

    } catch (setupError) {
      console.error("Dashboard setup error:", setupError);
      setConnectionStatus("error");
      setLoading(false);
    }

    return () => {
      unsubscribeRefs.current.forEach(unsubscribe => {
        if (unsubscribe && typeof unsubscribe === "function") {
          unsubscribe();
        }
      });
      unsubscribeRefs.current = [];
      listenersSetupRef.current = false;
    };
  }, [getDriverData]);

  // Initialize on mount
  useEffect(() => {
    const cleanup = setupRealTimeListeners();

    return () => {
      if (cleanup) cleanup();
    };
  }, [setupRealTimeListeners]);

  // Delete functions
  const deleteTrip = async (tripId, driverId) => {
    try {
      const collectionsToCheck = ["trips", "Trips", "trip_logs", "TripLogs", "trip_data", "trip_records"];
      for (const colName of collectionsToCheck) {
        try {
          const tripRef = doc(db, colName, tripId);
          const tripSnap = await getDoc(tripRef);
          if (tripSnap.exists()) {
            await deleteDoc(tripRef);
            
            // Update stats
            setStats(prev => ({
              ...prev,
              totalTrips: Math.max(0, prev.totalTrips - 1),
              ongoingTrips: Math.max(0, prev.ongoingTrips - 1)
            }));
            
            // Update recent trips
            setRecentTrips(prev => prev.filter(trip => trip.id !== tripId));
            
            alert("Trip deleted successfully");
            return;
          }
        } catch (e) {
          continue;
        }
      }
      throw new Error("Trip not found");
    } catch (error) {
      console.error("Error deleting trip:", error);
      alert("Error deleting trip: " + error.message);
    }
  };

  const deleteAlert = async (alertId, collectionName) => {
    try {
      if (!collectionName) {
        const collections = ["alerts", "accidents", "emergencies", "safety_alerts", "alert_logs"];
        for (const col of collections) {
          try {
            const alertRef = doc(db, col, alertId);
            const alertSnap = await getDoc(alertRef);
            if (alertSnap.exists()) {
              await deleteDoc(alertRef);
              
              // Update stats
              setStats(prev => ({
                ...prev,
                todayAlerts: Math.max(0, prev.todayAlerts - 1)
              }));
              
              // Update recent alerts
              setRecentAlerts(prev => prev.filter(alert => alert.id !== alertId));
              
              alert("Alert deleted successfully");
              return;
            }
          } catch (e) {
            continue;
          }
        }
        throw new Error("Alert not found");
      } else {
        await deleteDoc(doc(db, collectionName, alertId));
        
        setStats(prev => ({
          ...prev,
          todayAlerts: Math.max(0, prev.todayAlerts - 1)
        }));
        setRecentAlerts(prev => prev.filter(alert => alert.id !== alertId));
        
        alert("Alert deleted successfully");
      }
    } catch (error) {
      console.error("Error deleting alert:", error);
      alert("Error deleting alert: " + error.message);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!itemToDelete || !deleteType) return;

    try {
      if (deleteType === 'trip') {
        await deleteTrip(itemToDelete.id, itemToDelete.driverId);
      } else if (deleteType === 'alert') {
        await deleteAlert(itemToDelete.id, itemToDelete.collection);
      }
    } catch (error) {
      console.error("Error in delete confirmation:", error);
      alert("Error deleting item: " + error.message);
    } finally {
      setShowDeleteModal(false);
      setItemToDelete(null);
      setDeleteType('');
    }
  };

  const handleDeleteClick = (item, type) => {
    setItemToDelete(item);
    setDeleteType(type);
    setShowDeleteModal(true);
  };

  // Utility functions
  const formatTime = (dateStr) => {
    if (!dateStr) return "Unknown time";
    try {
      const d = dateStr?.toDate ? dateStr.toDate() : new Date(dateStr);
      if (isNaN(d.getTime())) return "Invalid date";
      
      const now = new Date();
      const diff = now - d;
      const mins = Math.floor(diff / 60000);
      const hrs = Math.floor(mins / 60);
      const days = Math.floor(hrs / 24);
      
      if (mins < 1) return "Just now";
      if (mins < 60) return `${mins} min ago`;
      if (hrs < 24) return `${hrs} hr ago`;
      if (days < 7) return `${days} day${days > 1 ? 's' : ''} ago`;
      return d.toLocaleDateString();
    } catch {
      return "Invalid date";
    }
  };

  const formatDistance = (km) => {
    const d = parseFloat(km);
    if (isNaN(d)) return "0 km";
    if (d < 0.001) return "< 0.001 km";
    if (d < 1) return `${(d * 1000).toFixed(0)} m`;
    return `${d.toFixed(2)} km`;
  };

  const formatTripDuration = (seconds) => {
    if (!seconds && seconds !== 0) return '0h 0m';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  };

  const handleModuleClick = (module) => {
    navigate(`/${module}`);
  };

  const handleRefresh = async () => {
    setLoading(true);
    setConnectionStatus("refreshing");
    
    // Clear cache and reload
    driverCache.clear();
    driverCacheTimestamp.current.clear();
    
    // Clean up and restart listeners
    unsubscribeRefs.current.forEach(unsubscribe => {
      if (unsubscribe && typeof unsubscribe === "function") {
        unsubscribe();
      }
    });
    unsubscribeRefs.current = [];
    listenersSetupRef.current = false;
    
    setTimeout(() => {
      setupRealTimeListeners();
    }, 500);
  };

  if (loading) {
    return (
      <div className="dashboard-loading">
        <div className="loading-spinner"></div>
        <p>Initializing Dashboard...</p>
        <div className="loading-details">
          <small>Connecting to Firestore...</small>
          <div className="connection-status-indicator">
            <span className={`status-dot ${connectionStatus}`}></span>
            {connectionStatus.charAt(0).toUpperCase() + connectionStatus.slice(1)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`dashboard-container ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {/* Sidebar */}
      <div className="sidebar">
        <div className="sidebar-header">
          <div className="logo-container">
            <div className="logo">🚗</div>
            {!sidebarCollapsed && (
              <div>
                <h2>DriveMate AI</h2>
                <p className="sidebar-subtitle">Dashboard</p>
              </div>
            )}
          </div>
          <div className="connection-status">
            <span className={`status-dot ${connectionStatus}`}></span>
            {!sidebarCollapsed && (connectionStatus === "connected" ? "Live" : connectionStatus)}
          </div>
        </div>
        
        <nav className="sidebar-nav">
          <div className="nav-section">
            {!sidebarCollapsed && <h3>MAIN MODULES</h3>}
            <button className="nav-item active" title="Dashboard">
              <span className="icon">📊</span>
              {!sidebarCollapsed && <span>Dashboard</span>}
            </button>
            <button className="nav-item" onClick={() => navigate("/alerts")} title="Alerts">
              <span className="icon">🚨</span>
              {!sidebarCollapsed && <span>Alerts Dashboard</span>}
            </button>
            <button className="nav-item" onClick={() => navigate("/users")} title="Users">
              <span className="icon">👥</span>
              {!sidebarCollapsed && <span>User Management</span>}
            </button>
            <button className="nav-item" onClick={() => navigate("/monitoring")} title="Monitoring">
              <span className="icon">🚗</span>
              {!sidebarCollapsed && <span>Live Monitoring</span>}
            </button>
            <button className="nav-item" onClick={() => navigate("/trips")} title="Trips">
              <span className="icon">📍</span>
              {!sidebarCollapsed && <span>Trip Management</span>}
            </button>
          </div>
        </nav>
        
        <div className="sidebar-footer">
          {!sidebarCollapsed && (
            <div className="dashboard-stats">
              <div className="stat-item">
                <span className="stat-number">{stats.totalUsers}</span>
                <span className="stat-label">Users</span>
              </div>
              <div className="stat-item">
                <span className="stat-number">{stats.activeDrivers}</span>
                <span className="stat-label">Active</span>
              </div>
            </div>
          )}
          <button className="refresh-btn" onClick={handleRefresh} title="Refresh">
            <span className="icon">🔄</span>
            {!sidebarCollapsed && <span>Refresh</span>}
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="main-content">
        <header className="dashboard-header">
          <div className="header-title">
            <h1>Dashboard Overview</h1>
            <p>Real-time monitoring • Last updated: {formatTime(lastUpdate)}</p>
          </div>
          <div className="header-stats">
            <div className="stat-card">
              <div className="stat-icon">🚗</div>
              <div className="stat-info">
                <h3>{stats.totalDrivers}</h3>
                <p>Total Drivers</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">🟢</div>
              <div className="stat-info">
                <h3>{stats.activeDrivers}</h3>
                <p>Active Now</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">📍</div>
              <div className="stat-info">
                <h3>{stats.ongoingTrips}</h3>
                <p>On Trips</p>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">🚨</div>
              <div className="stat-info">
                <h3>{stats.todayAlerts}</h3>
                <p>Today's Alerts</p>
              </div>
            </div>
          </div>
        </header>

        {/* Stats Grid */}
        <div className="stats-grid">
          {[
            { key: 'totalUsers', label: 'Total Users', icon: '👥', color: '#3B82F6' },
            { key: 'totalDrivers', label: 'Total Drivers', icon: '🚗', color: '#10B981' },
            { key: 'totalFamilies', label: 'Family Accounts', icon: '👨‍👩‍👧‍👦', color: '#8B5CF6' },
            { key: 'activeDrivers', label: 'Active Drivers', icon: '🟢', color: '#059669' },
            { key: 'ongoingTrips', label: 'Ongoing Trips', icon: '📍', color: '#F59E0B' },
            { key: 'todayAlerts', label: "Today's Alerts", icon: '⚠️', color: '#EF4444' },
            { key: 'totalDistance', label: 'Total Distance', icon: '📏', color: '#6366F1' },
            { key: 'totalTrips', label: 'Total Trips', icon: '🚀', color: '#EC4899' },
            { key: 'pendingVerifications', label: 'Pending Verifications', icon: '⏳', color: '#F59E0B' },
          ].map(stat => (
            <div key={stat.key} className="stat-card" style={{ '--card-color': stat.color }}>
              <div className="stat-icon">{stat.icon}</div>
              <div className="stat-info">
                <h3>{stat.key === 'totalDistance' ? formatDistance(stats[stat.key]) : stats[stat.key]}</h3>
                <p>{stat.label}</p>
                {stat.key === 'pendingVerifications' && stats[stat.key] > 0 && (
                  <div className="stat-alert">Requires Attention</div>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Content Sections */}
        <div className="content-sections">
          {/* Pending Verifications */}
          {stats.pendingVerifications > 0 && (
            <div className="content-card verification-card">
              <div className="card-header">
                <h3>Pending Verifications ({stats.pendingVerifications})</h3>
                <button 
                  className="btn-primary"
                  onClick={() => navigate("/AdminVerification")}
                >
                  Review All
                </button>
              </div>
              <div className="applications-list">
                {pendingApplications.map(application => (
                  <div key={application.id} className="application-item">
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
                          <strong>{application.name || application.fullName || "Unknown User"}</strong>
                          <span className="app-time">{formatTime(application.submittedAt)}</span>
                        </div>
                        <div className="app-details">
                          <span>📧 {application.email || "No email"}</span>
                          {(application.vehicleType || application.vehicleNumber) && (
                            <span>🚗 {application.vehicleType || ""} {application.vehicleNumber || ""}</span>
                          )}
                        </div>
                        {(application.licenseNumber || application.driverLicense) && (
                          <div className="app-license">
                            <span>📄 License: {application.licenseNumber || application.driverLicense}</span>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="app-actions">
                      <button 
                        className="btn-view"
                        onClick={() => navigate("/AdminVerification")}
                      >
                        Review
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Online Drivers */}
          <div className="content-card">
            <div className="card-header">
              <h3>Online Drivers ({activeDrivers.length})</h3>
              <button 
                className="btn-secondary"
                onClick={() => navigate("/monitoring")}
              >
                View Live
              </button>
            </div>
            <div className="drivers-list">
              {activeDrivers.length > 0 ? activeDrivers.map(drv => (
                <div key={drv.id} className="driver-item">
                  <div className="driver-avatar">
                    {drv.profileImage ? (
                      <img src={drv.profileImage} alt={drv.name} />
                    ) : (
                      <div className="avatar-placeholder">
                        {drv.name?.charAt(0)?.toUpperCase() || '👤'}
                      </div>
                    )}
                  </div>
                  <div className="driver-info">
                    <h4>{drv.name}</h4>
                    <p>{drv.email}</p>
                    {drv.vehicle && <span className="vehicle">{drv.vehicle}</span>}
                  </div>
                  <div className="status online">● Online</div>
                </div>
              )) : (
                <div className="no-data">
                  <span>👥</span>
                  <p>No active drivers</p>
                </div>
              )}
            </div>
          </div>

          {/* Recent Trips */}
          <div className="content-card">
            <div className="card-header">
              <h3>Recent Trips ({recentTrips.length})</h3>
              <button 
                className="btn-secondary"
                onClick={() => navigate("/trips")}
              >
                View All
              </button>
            </div>
            <div className="trips-list">
              {recentTrips.length > 0 ? recentTrips.map(trip => (
                <div key={trip.id} className="trip-item">
                  <div className="trip-main">
                    <div className="trip-avatar">
                      {trip.driverProfilePic ? (
                        <img src={trip.driverProfilePic} alt={trip.driverName} />
                      ) : (
                        <div className="avatar-placeholder">
                          {trip.driverName?.charAt(0)?.toUpperCase() || '👤'}
                        </div>
                      )}
                    </div>
                    <div className="trip-info">
                      <div className="trip-header">
                        <strong>{trip.driverName}</strong>
                        <span className={`trip-status ${trip.status}`}>
                          {trip.status === 'active' ? 'Active' : 
                           trip.status === 'recent' ? 'Recent' : 'Completed'}
                        </span>
                      </div>
                      <div className="trip-details">
                        <span>Distance: {formatDistance(trip.distance)}</span>
                        <span>Duration: {formatTripDuration(trip.duration)}</span>
                        <span>Avg Speed: {trip.avgSpeed?.toFixed(1) || '0.0'} km/h</span>
                      </div>
                      <div className="trip-behavioral">
                        <span className="behavior-badge smooth">Smooth: {trip.smoothScore}%</span>
                        <span className="behavior-badge brakes">Brakes: {trip.hardBrakes}</span>
                        <span className="behavior-badge accel">Accel: {trip.rapidAccelerations}</span>
                      </div>
                      <div className="trip-time">{formatTime(trip.startTime)}</div>
                    </div>
                  </div>
                  <button 
                    className="delete-btn"
                    onClick={() => handleDeleteClick(trip, 'trip')}
                    title="Delete Trip"
                  >
                    🗑️
                  </button>
                </div>
              )) : (
                <div className="no-data">
                  <span>📍</span>
                  <p>No recent trips</p>
                </div>
              )}
            </div>
          </div>

          {/* Recent Alerts */}
          <div className="content-card">
            <div className="card-header">
              <h3>Recent Alerts ({recentAlerts.length})</h3>
              <button 
                className="btn-secondary"
                onClick={() => navigate("/alerts")}
              >
                View All
              </button>
            </div>
            <div className="alerts-list">
              {recentAlerts.length > 0 ? recentAlerts.map(alert => (
                <div key={alert.id} className={`alert-item ${alert.severity}`}>
                  <div className="alert-main">
                    <div className="alert-avatar">
                      {alert.driverProfilePic ? (
                        <img src={alert.driverProfilePic} alt={alert.driverName} />
                      ) : (
                        <div className="avatar-placeholder">
                          {alert.driverName?.charAt(0)?.toUpperCase() || '👤'}
                        </div>
                      )}
                    </div>
                    <div className="alert-info">
                      <div className="alert-header">
                        <strong>{alert.driverName}</strong>
                        <span className={`alert-priority ${alert.severity}`}>
                          {alert.severity.toUpperCase()} {alert.type.toUpperCase().replace('_', ' ')}
                        </span>
                      </div>
                      {alert.message && (
                        <div className="alert-message">{alert.message}</div>
                      )}
                      <div className="alert-details">
                        {alert.gForce > 0 && <span>G-Force: {alert.gForce}g</span>}
                        {alert.speed > 0 && <span>Speed: {alert.speed} km/h</span>}
                        {alert.response && <span>Response: {alert.response}</span>}
                      </div>
                      <div className="alert-time">{formatTime(alert.timestamp)}</div>
                    </div>
                  </div>
                  <button 
                    className="delete-btn"
                    onClick={() => handleDeleteClick(alert, 'alert')}
                    title="Delete Alert"
                  >
                    🗑️
                  </button>
                </div>
              )) : (
                <div className="no-data">
                  <span>✅</span>
                  <p>No recent alerts</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {showDeleteModal && (
        <div className="modal-overlay" onClick={() => setShowDeleteModal(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Confirm Deletion</h2>
              <button className="close-btn" onClick={() => setShowDeleteModal(false)}>×</button>
            </div>
            <div className="modal-body">
              <div className="delete-warning">
                <div className="warning-icon">⚠️</div>
                <div>
                  <p>Are you sure you want to delete this {deleteType}?</p>
                  {itemToDelete && (
                    <div className="warning-details">
                      <p><strong>{deleteType === 'trip' ? 'Trip by' : 'Alert for'}:</strong> {itemToDelete.driverName}</p>
                      {deleteType === 'trip' ? (
                        <>
                          <p><strong>Distance:</strong> {formatDistance(itemToDelete.distance)}</p>
                          <p><strong>Date:</strong> {formatTime(itemToDelete.startTime)}</p>
                        </>
                      ) : (
                        <>
                          <p><strong>Type:</strong> {itemToDelete.severity} {itemToDelete.type}</p>
                          {itemToDelete.gForce > 0 && <p><strong>G-Force:</strong> {itemToDelete.gForce}g</p>}
                        </>
                      )}
                    </div>
                  )}
                  <p className="warning-text">
                    This action cannot be undone and will permanently remove the data.
                  </p>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn-secondary" onClick={() => setShowDeleteModal(false)}>
                Cancel
              </button>
              <button className="btn-danger" onClick={handleDeleteConfirm}>
                Delete {deleteType === 'trip' ? 'Trip' : 'Alert'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}