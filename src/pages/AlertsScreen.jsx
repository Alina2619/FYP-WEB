import React, { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  doc,
  getDoc,
  getDocs,
  limit,
  updateDoc,
  Timestamp,
  where
} from "firebase/firestore";
import { db } from "../firebaseConfig";
import "./AlertsScreen.css";

export default function AlertsScreen() {
  const navigate = useNavigate();
  
  // Refs for unsubscribing listeners
  const unsubscribeRefs = useRef([]);

  const [alerts, setAlerts] = useState([]);
  const [filteredAlerts, setFilteredAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [selectedAlert, setSelectedAlert] = useState(null);
  const [selectedDriver, setSelectedDriver] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(new Date());
  const [connectionStatus, setConnectionStatus] = useState("connecting");
  const [debugInfo, setDebugInfo] = useState("");
  const [alertsStats, setAlertsStats] = useState({
    total: 0,
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    resolved: 0,
    pending: 0
  });

  // Cache for driver data
  const driverCache = useRef(new Map());

  // Helper function to get driver data - Updated with caching
  const getDriverData = useCallback(async (driverId) => {
    if (!driverId || driverId === "unknown" || driverId === "null" || driverId === "undefined") {
      return {
        name: "Unknown Driver",
        profileImage: null,
        vehicleInfo: "Unknown Vehicle",
        licenseNumber: "N/A",
        phone: "N/A",
        email: "N/A",
        isOnline: false
      };
    }

    // Check cache first
    if (driverCache.current.has(driverId)) {
      return driverCache.current.get(driverId);
    }

    // Try multiple collections (including "users" from mobile app)
    const collectionsToTry = ["users", "Users", "drivers", "Drivers", "drivers_data"];
    
    for (const collectionName of collectionsToTry) {
      try {
        const userDoc = await getDoc(doc(db, collectionName, driverId));
        if (userDoc.exists()) {
          const data = userDoc.data();
          
          // Extract name from multiple possible fields
          let name = "Unknown Driver";
          if (data.name) name = data.name;
          else if (data.fullName) name = data.fullName;
          else if (data.firstName || data.lastName) {
            name = `${data.firstName || ''} ${data.lastName || ''}`.trim();
          }
          else if (data.username) name = data.username;
          else if (data.email) name = data.email.split('@')[0];
          
          const driverData = {
            id: driverId,
            name: name || `Driver ${driverId.substring(0, 6)}`,
            profileImage: data.profileImage || data.photoURL || data.profileImageUrl || null,
            vehicleInfo: data.vehicleType || data.vehicleModel || data.vehicle || 
                       data.carModel || data.carInfo || data.vehicleNumber || "Unknown Vehicle",
            licenseNumber: data.driverLicense || data.licenseNumber || 
                         data.license || data.licensePlate || "N/A",
            phone: data.phoneNumber || data.phone || data.mobile || data.contactNumber || "N/A",
            email: data.email || "N/A",
            isOnline: data.isOnline || data.status === "online" || false
          };
          
          driverCache.current.set(driverId, driverData);
          return driverData;
        }
      } catch (error) {
        console.warn(`Collection ${collectionName} not accessible for driver ${driverId}:`, error.message);
        continue;
      }
    }

    console.warn(`⚠️ No driver found for ID: ${driverId}`);
    const defaultData = {
      id: driverId,
      name: `Driver (${driverId.substring(0, 6)})`,
      profileImage: null,
      vehicleInfo: "Unknown Vehicle",
      licenseNumber: "N/A",
      phone: "N/A",
      email: "N/A",
      isOnline: false
    };
    driverCache.current.set(driverId, defaultData);
    return defaultData;
  }, []);

  // Format location data - IMPROVED to always show address when available
  const formatLocation = useCallback((alert) => {
    if (!alert) return { text: "Location unknown", coordinates: null, address: null };
    
    // Check for address directly in alert
    if (alert.address && alert.address !== "Location unknown" && alert.address !== "Unknown") {
      return {
        text: alert.address,
        coordinates: alert.location || alert.coords || null,
        address: alert.address
      };
    }
    
    // Check for location object with address
    if (alert.location) {
      if (typeof alert.location === 'string') {
        return {
          text: alert.location,
          coordinates: null,
          address: alert.location
        };
      }
      
      if (alert.location.address) {
        return {
          text: alert.location.address,
          coordinates: alert.location,
          address: alert.location.address
        };
      }
      
      // Has coordinates but no address
      if (alert.location.latitude !== undefined || alert.location.lat !== undefined) {
        const lat = alert.location.latitude || alert.location.lat;
        const lng = alert.location.longitude || alert.location.lng || alert.location.lon;
        if (lat && lng) {
          return {
            text: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
            coordinates: { lat, lng },
            address: null
          };
        }
      }
    }
    
    // Check for coords object
    if (alert.coords) {
      if (alert.coords.address) {
        return {
          text: alert.coords.address,
          coordinates: alert.coords,
          address: alert.coords.address
        };
      }
      
      if (alert.coords.latitude !== undefined) {
        return {
          text: `${alert.coords.latitude.toFixed(6)}, ${alert.coords.longitude.toFixed(6)}`,
          coordinates: { lat: alert.coords.latitude, lng: alert.coords.longitude },
          address: null
        };
      }
    }
    
    return { text: "Location unknown", coordinates: null, address: null };
  }, []);

  // Process alert data from Firestore - UPDATED with better location handling
  const processAlertData = useCallback(async (alertDoc) => {
    const alert = alertDoc.data();
    const alertId = alertDoc.id;
    
    // Get driver ID from multiple possible fields
    const driverId = alert.userId || alert.userUid || alert.driverId || 
                     alert.driverUid || alert.uid || alert.userID || alert.driverID;
    
    // Get driver data
    const driverData = await getDriverData(driverId);
    
    // Parse timestamp
    let timestamp;
    try {
      if (alert.timestamp) {
        timestamp = alert.timestamp.toDate ? alert.timestamp.toDate() : 
                   new Date(alert.timestamp.seconds * 1000);
      } else if (alert.createdAt) {
        timestamp = alert.createdAt.toDate ? alert.createdAt.toDate() : 
                   new Date(alert.createdAt.seconds * 1000);
      } else if (alert.date) {
        timestamp = alert.date.toDate ? alert.date.toDate() : 
                   new Date(alert.date.seconds * 1000);
      } else {
        timestamp = new Date();
      }
    } catch (error) {
      console.error("Error parsing timestamp:", error);
      timestamp = new Date();
    }
    
    // Determine alert type
    let type = alert.type || "alert";
    if (alert.impactDetected || (alert.gForce && alert.gForce > 3.5)) type = "accident";
    if (alert.userResponse === "no_response") type = "emergency";
    if (alert.speed && alert.speed > 85) type = "speeding";
    if (alert.violations && alert.violations.length > 0) type = "violation";
    if (alert.test) type = "test";
    
    // Determine severity
    let severity = alert.severity || "medium";
    const gForce = parseFloat(alert.gForce) || 0;
    const speed = parseFloat(alert.speed) || 0;
    
    if (!alert.severity) {
      if (gForce > 4 || type === "emergency" || alert.userResponse === "no_response") {
        severity = "critical";
      } else if (gForce > 2.5 || speed > 100 || alert.impactDetected === true) {
        severity = "high";
      } else if (gForce > 1.5 || speed > 85) {
        severity = "medium";
      } else {
        severity = "low";
      }
    }
    
    // Determine status
    let status = alert.status || "pending";
    if (alert.userResponse === "safe") status = "resolved";
    if (alert.userResponse === "no_response") status = "emergency";
    if (alert.test) status = "test";
    
    // Create alert message
    let message = alert.message || alert.description || "";
    if (!message) {
      switch (type) {
        case "accident":
          message = `Impact detected (${gForce.toFixed(1)}g at ${speed.toFixed(0)} km/h)`;
          break;
        case "emergency":
          message = "No response from driver - Emergency services notified";
          break;
        case "speeding":
          message = `Speeding violation (${speed.toFixed(0)} km/h)`;
          break;
        case "violation":
          message = "Safety violation detected";
          break;
        case "test":
          message = "Test accident simulation";
          break;
        default:
          message = "Safety alert detected";
      }
    }
    
    // IMPROVED: Get location data with address priority
    let location = null;
    let address = null;
    
    // Check if address is directly available
    if (alert.address) {
      address = alert.address;
    }
    
    // Check location object
    if (alert.location) {
      if (typeof alert.location === 'string') {
        address = address || alert.location;
      } else {
        if (alert.location.address) {
          address = address || alert.location.address;
        }
        if (alert.location.latitude !== undefined || alert.location.lat !== undefined) {
          location = {
            lat: alert.location.latitude || alert.location.lat,
            lng: alert.location.longitude || alert.location.lng || alert.location.lon,
            accuracy: alert.location.accuracy
          };
        }
      }
    }
    
    // Check coords object
    if (alert.coords) {
      if (alert.coords.address) {
        address = address || alert.coords.address;
      }
      if (alert.coords.latitude !== undefined) {
        location = {
          lat: alert.coords.latitude,
          lng: alert.coords.longitude,
          accuracy: alert.coords.accuracy
        };
      }
    }
    
    // Check for separate lat/lng fields
    if (!location) {
      const lat = alert.lat || alert.latitude;
      const lng = alert.lng || alert.lon || alert.longitude;
      if (lat && lng) {
        location = { lat, lng };
      }
    }
    
    // If we have location but no address, format coordinates
    if (location && !address) {
      address = `${location.lat.toFixed(6)}, ${location.lng.toFixed(6)}`;
    }
    
    // If we still have no location info, check for geofence or other location fields
    if (!address && !location) {
      if (alert.geofenceLocation) address = alert.geofenceLocation;
      else if (alert.geofenceName) address = `Geofence: ${alert.geofenceName}`;
      else if (alert.zone) address = `Zone: ${alert.zone}`;
      else if (alert.area) address = `Area: ${alert.area}`;
    }
    
    // Extract sensor data
    const soundLevel = parseInt(alert.soundLevel) || 0;
    const orientation = alert.orientation || null;
    const impactDetected = alert.impactDetected || false;
    const isTest = alert.test || false;
    
    // Extract user response
    const userResponse = alert.userResponse || "none";
    let responseTime = null;
    if (alert.responseTime) {
      try {
        responseTime = alert.responseTime.toDate ? alert.responseTime.toDate() : 
                      new Date(alert.responseTime.seconds * 1000);
      } catch (e) {
        responseTime = null;
      }
    }
    
    return {
      id: alertId,
      driverId: driverId,
      driverData: driverData,
      timestamp: timestamp,
      type: type,
      severity: severity,
      status: status,
      message: message,
      address: address || "Location unknown",
      location: location,
      data: {
        gForce: gForce,
        speed: speed,
        soundLevel: soundLevel,
        orientation: orientation,
        userResponse: userResponse,
        responseTime: responseTime,
        impactDetected: impactDetected,
        isTest: isTest,
        collection: alertDoc.ref.parent.id,
        accuracy: alert.accuracy,
        altitude: alert.altitude,
        heading: alert.heading,
        altitudeAccuracy: alert.altitudeAccuracy,
        geofenceName: alert.geofenceName,
        geofenceLocation: alert.geofenceLocation,
        zone: alert.zone,
        area: alert.area
      }
    };
  }, [getDriverData]);

  // Setup real-time listeners for alerts
  useEffect(() => {
    const setupListeners = async () => {
      console.log("🚨 Setting up Alerts listeners...");
      setLoading(true);
      setConnectionStatus("connecting");
      
      // Clean up previous listeners
      unsubscribeRefs.current.forEach(unsubscribe => {
        if (unsubscribe && typeof unsubscribe === "function") {
          unsubscribe();
        }
      });
      unsubscribeRefs.current = [];

      let debugMessages = [];
      let collectionsFound = false;

      try {
        // PRIMARY COLLECTION: "accidents" (from mobile app)
        try {
          const accidentsQuery = query(
            collection(db, "accidents"),
            orderBy("timestamp", "desc"),
            limit(100)
          );

          const unsubscribe = onSnapshot(
            accidentsQuery,
            async (snapshot) => {
              try {
                console.log(`🚨 accidents snapshot: ${snapshot.docs.length} alerts`);
                collectionsFound = true;
                
                const alertsData = await Promise.all(
                  snapshot.docs.map(async (docSnap) => {
                    return await processAlertData(docSnap);
                  })
                );
                
                setAlerts(prevAlerts => {
                  // Filter out old accidents and add new ones
                  const existingIds = new Set(prevAlerts
                    .filter(a => a.data.collection !== "accidents")
                    .map(a => a.id));
                  
                  const newAlerts = alertsData.filter(alert => !existingIds.has(alert.id));
                  const updatedAlerts = [...prevAlerts.filter(a => a.data.collection !== "accidents"), ...newAlerts]
                    .sort((a, b) => b.timestamp - a.timestamp);
                  
                  updateAlertsStats(updatedAlerts);
                  return updatedAlerts;
                });
                
              } catch (error) {
                console.error(`❌ Error processing accidents alerts:`, error);
              }
            },
            (error) => {
              console.error(`❌ accidents listener error:`, error);
            }
          );
          
          unsubscribeRefs.current.push(unsubscribe);
          debugMessages.push(`accidents (${snapshot?.docs?.length || 0})`);
        } catch (error) {
          console.error("Could not access accidents collection:", error.message);
        }

        // SECONDARY COLLECTION: "alerts"
        try {
          const alertsQuery = query(
            collection(db, "alerts"),
            orderBy("timestamp", "desc"),
            limit(50)
          );

          const unsubscribe = onSnapshot(
            alertsQuery,
            async (snapshot) => {
              try {
                console.log(`🚨 alerts snapshot: ${snapshot.docs.length} alerts`);
                collectionsFound = true;
                
                const alertsData = await Promise.all(
                  snapshot.docs.map(async (docSnap) => {
                    return await processAlertData(docSnap);
                  })
                );
                
                setAlerts(prevAlerts => {
                  const existingIds = new Set(prevAlerts.map(a => a.id));
                  const newAlerts = alertsData.filter(alert => !existingIds.has(alert.id));
                  const updatedAlerts = [...prevAlerts, ...newAlerts]
                    .sort((a, b) => b.timestamp - a.timestamp);
                  
                  updateAlertsStats(updatedAlerts);
                  return updatedAlerts;
                });
                
              } catch (error) {
                console.error(`❌ Error processing alerts:`, error);
              }
            }
          );
          
          unsubscribeRefs.current.push(unsubscribe);
          debugMessages.push(`alerts (${snapshot?.docs?.length || 0})`);
        } catch (error) {
          console.log("alerts collection not accessible:", error.message);
        }

        // Try other collections
        const otherCollections = ["safety_alerts", "violations", "notifications", "emergencies"];
        
        for (const collectionName of otherCollections) {
          try {
            const testQuery = query(collection(db, collectionName), limit(1));
            const testSnapshot = await getDocs(testQuery);
            
            if (!testSnapshot.empty) {
              const alertsQuery = query(
                collection(db, collectionName),
                orderBy("timestamp", "desc"),
                limit(25)
              );

              const unsubscribe = onSnapshot(alertsQuery, async (snapshot) => {
                try {
                  collectionsFound = true;
                  const alertsData = await Promise.all(
                    snapshot.docs.map(async (docSnap) => {
                      return await processAlertData(docSnap);
                    })
                  );
                  
                  setAlerts(prevAlerts => {
                    const existingIds = new Set(prevAlerts.map(a => a.id));
                    const newAlerts = alertsData.filter(alert => !existingIds.has(alert.id));
                    const updatedAlerts = [...prevAlerts, ...newAlerts]
                      .sort((a, b) => b.timestamp - a.timestamp);
                    
                    updateAlertsStats(updatedAlerts);
                    return updatedAlerts;
                  });
                  
                } catch (error) {
                  console.error(`Error processing ${collectionName}:`, error);
                }
              });
              
              unsubscribeRefs.current.push(unsubscribe);
              debugMessages.push(collectionName);
            }
          } catch (error) {
            // Collection doesn't exist or can't be accessed
            continue;
          }
        }
        
        if (debugMessages.length === 0) {
          debugMessages.push("No alert collections found. Mobile app may not have sent any alerts yet.");
        }
        
        setDebugInfo(debugMessages.join(' | '));
        setConnectionStatus("connected");
        setLoading(false);
        setLastUpdated(new Date());
        
      } catch (setupError) {
        console.error("❌ Setup error:", setupError);
        setError(`Failed to initialize: ${setupError.message}`);
        setConnectionStatus("error");
        setLoading(false);
      }
    };

    setupListeners();

    // Auto-refresh every 30 seconds
    const refreshInterval = setInterval(() => {
      setLastUpdated(new Date());
    }, 30000);

    return () => {
      console.log("🧹 Cleaning up alert listeners...");
      unsubscribeRefs.current.forEach(unsubscribe => {
        if (unsubscribe && typeof unsubscribe === "function") {
          unsubscribe();
        }
      });
      unsubscribeRefs.current = [];
      clearInterval(refreshInterval);
    };
  }, [processAlertData]);

  // Update alerts statistics
  const updateAlertsStats = useCallback((alertsArray) => {
    const stats = {
      total: alertsArray.length,
      critical: alertsArray.filter(a => a.severity === "critical").length,
      high: alertsArray.filter(a => a.severity === "high").length,
      medium: alertsArray.filter(a => a.severity === "medium").length,
      low: alertsArray.filter(a => a.severity === "low").length,
      resolved: alertsArray.filter(a => a.status === "resolved").length,
      pending: alertsArray.filter(a => a.status === "pending" || a.status === "emergency").length
    };
    setAlertsStats(stats);
  }, []);

  // Filter alerts based on search and filters
  useEffect(() => {
    let filtered = [...alerts];

    // Apply search filter
    if (searchTerm.trim()) {
      const searchLower = searchTerm.toLowerCase().trim();
      filtered = filtered.filter(alert =>
        (alert.driverData?.name?.toLowerCase() || '').includes(searchLower) ||
        (alert.driverData?.vehicleInfo?.toLowerCase() || '').includes(searchLower) ||
        (alert.driverData?.licenseNumber?.toLowerCase() || '').includes(searchLower) ||
        (alert.message?.toLowerCase() || '').includes(searchLower) ||
        (alert.address?.toLowerCase() || '').includes(searchLower) ||
        alert.type?.toLowerCase().includes(searchLower) ||
        alert.severity?.toLowerCase().includes(searchLower)
      );
    }

    // Apply severity filter
    if (severityFilter !== "all") {
      filtered = filtered.filter(alert => alert.severity === severityFilter);
    }

    // Apply type filter
    if (typeFilter !== "all") {
      filtered = filtered.filter(alert => alert.type === typeFilter);
    }

    // Apply status filter
    if (statusFilter !== "all") {
      filtered = filtered.filter(alert => alert.status === statusFilter);
    }

    setFilteredAlerts(filtered);
  }, [alerts, searchTerm, severityFilter, typeFilter, statusFilter]);

  // Utility functions
  const formatTimeAgo = (date) => {
    if (!date) return "Just now";
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return "Invalid date";
      const now = new Date();
      const diff = Math.floor((now - d) / 1000);
      
      if (diff < 60) return "Just now";
      if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
      if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
      if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
      return d.toLocaleDateString();
    } catch {
      return "Invalid date";
    }
  };

  const formatDateTime = (date) => {
    if (!date) return "N/A";
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return "Invalid date";
      return d.toLocaleString([], { 
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      });
    } catch {
      return "Invalid date";
    }
  };

  const getSeverityColor = (severity) => {
    switch (severity) {
      case "critical": return "#dc2626";
      case "high": return "#ef4444";
      case "medium": return "#f59e0b";
      case "low": return "#3b82f6";
      default: return "#6b7280";
    }
  };

  const getTypeColor = (type) => {
    switch (type) {
      case "accident": return "#dc2626";
      case "emergency": return "#ef4444";
      case "speeding": return "#f59e0b";
      case "violation": return "#3b82f6";
      case "test": return "#8b5cf6";
      default: return "#6b7280";
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case "resolved": return "#10b981";
      case "pending": return "#f59e0b";
      case "emergency": return "#ef4444";
      case "test": return "#8b5cf6";
      default: return "#6b7280";
    }
  };

  const getTypeIcon = (type) => {
    switch (type) {
      case "accident": return "💥";
      case "emergency": return "🚨";
      case "speeding": return "🚀";
      case "violation": return "⚠️";
      case "test": return "🧪";
      default: return "ℹ️";
    }
  };

  // Handle alert selection
  const handleAlertSelect = async (alert) => {
    setSelectedAlert(alert);
    setSelectedDriver(alert.driverData);
    
    // If driver data is incomplete, try to refresh it
    if (alert.driverId && (!alert.driverData.name || alert.driverData.name.includes("Unknown"))) {
      try {
        const updatedDriverData = await getDriverData(alert.driverId);
        setSelectedDriver(updatedDriverData);
      } catch (error) {
        console.error("Failed to refresh driver data:", error);
      }
    }
  };

  // Handle mark as resolved
  const handleMarkResolved = async (alertId, collectionName) => {
    try {
      // Find and update in the correct collection
      let foundCollection = collectionName;
      
      if (!foundCollection) {
        // Try to find the collection
        const collections = ["accidents", "alerts", "safety_alerts", "violations", "notifications", "emergencies"];
        for (const col of collections) {
          try {
            const alertRef = doc(db, col, alertId);
            const alertSnap = await getDoc(alertRef);
            if (alertSnap.exists()) {
              foundCollection = col;
              break;
            }
          } catch (e) {
            continue;
          }
        }
      }
      
      if (foundCollection) {
        const alertRef = doc(db, foundCollection, alertId);
        await updateDoc(alertRef, {
          status: "resolved",
          resolvedAt: Timestamp.now(),
          resolvedBy: "admin",
          userResponse: "safe"
        });
        
        // Update local state
        setAlerts(prevAlerts => 
          prevAlerts.map(alert => 
            alert.id === alertId 
              ? { 
                  ...alert, 
                  status: "resolved",
                  data: { ...alert.data, userResponse: "safe" }
                }
              : alert
          )
        );
        
        // Update selected alert if it's the same
        if (selectedAlert && selectedAlert.id === alertId) {
          setSelectedAlert(prev => ({ 
            ...prev, 
            status: "resolved",
            data: { ...prev.data, userResponse: "safe" }
          }));
        }
        
        console.log(`✅ Alert ${alertId} marked as resolved in ${foundCollection}`);
      } else {
        throw new Error("Could not find alert in any collection");
      }
    } catch (error) {
      console.error("❌ Error marking alert as resolved:", error);
      alert("Failed to mark alert as resolved. Please try again.");
    }
  };

  // Handle refresh
  const handleRefresh = () => {
    console.log("🔄 Manual refresh triggered");
    setLoading(true);
    setConnectionStatus("refreshing");
    // Clear cache and reload
    driverCache.current.clear();
    setAlerts([]);
    setFilteredAlerts([]);
    setTimeout(() => {
      window.location.reload();
    }, 1000);
  };

  // Get connection status display
  const getConnectionStatusDisplay = () => {
    switch (connectionStatus) {
      case "connected":
        return { text: "Live", color: "#10B981", icon: "🟢" };
      case "connecting":
        return { text: "Connecting...", color: "#F59E0B", icon: "🟡" };
      case "refreshing":
        return { text: "Refreshing...", color: "#3B82F6", icon: "🔄" };
      case "error":
        return { text: "Error", color: "#EF4444", icon: "🔴" };
      default:
        return { text: "Unknown", color: "#6B7280", icon: "⚫" };
    }
  };

  // Handle view on map - UPDATED to use address when available
  const handleViewOnMap = (alert) => {
    if (!alert) return;
    
    // Try to use address if available
    if (alert.address && alert.address !== "Location unknown" && !alert.address.includes(',')) {
      const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(alert.address)}`;
      window.open(url, '_blank');
      return;
    }
    
    // Try to use coordinates
    if (alert.location && alert.location.lat && alert.location.lng) {
      const url = `https://www.google.com/maps/search/?api=1&query=${alert.location.lat},${alert.location.lng}`;
      window.open(url, '_blank');
      return;
    }
    
    // Try to parse coordinates from address if it's a coordinate string
    if (alert.address && alert.address.includes(',')) {
      const coords = alert.address.split(',').map(Number);
      if (coords.length === 2 && !isNaN(coords[0]) && !isNaN(coords[1])) {
        const url = `https://www.google.com/maps/search/?api=1&query=${coords[0]},${coords[1]}`;
        window.open(url, '_blank');
        return;
      }
    }
    
    alert("Location data not available for this alert.");
  };

  // Handle view driver details
  const handleViewDriver = (driverId) => {
    if (driverId && driverId !== "unknown") {
      navigate(`/driver-details/${driverId}`);
    } else {
      alert("Driver ID not available");
    }
  };

  // Clear all filters
  const handleClearFilters = () => {
    setSearchTerm("");
    setSeverityFilter("all");
    setTypeFilter("all");
    setStatusFilter("all");
  };

  if (loading) {
    return (
      <div className="alerts-container">
        <div className="alerts-content">
          <div className="loading-container">
            <div className="loading-spinner"></div>
            <p>Loading Alerts Dashboard...</p>
            <div className="loading-details">
              <small>Connecting to Firestore...</small>
              <div className="connection-status-indicator">
                <span className="status-dot connecting"></span>
                Loading alert data from mobile app...
              </div>
              {debugInfo && <small className="debug-hint">Debug: {debugInfo}</small>}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="alerts-container">
      {/* Sidebar */}
      <div className="sidebar">
        <div className="sidebar-header">
          <div className="logo-container">
            <div className="logo">🚨</div>
            <div>
              <h2>DriveMate AI</h2>
              <p className="sidebar-subtitle">Alerts Dashboard</p>
            </div>
          </div>
          <div className="connection-status">
            <span 
              className="status-dot" 
              style={{ 
                backgroundColor: getConnectionStatusDisplay().color,
                animation: connectionStatus === "connected" ? "pulse 2s infinite" : "none"
              }}
            ></span>
            {getConnectionStatusDisplay().text}
          </div>
        </div>
        
        <nav className="sidebar-nav">
          <div className="nav-section">
            <h3>MAIN MODULES</h3>
            <button className="nav-item" onClick={()=>navigate("/Dashboard")}>
              <span className="icon">📊</span>
              <span>Dashboard</span>
            </button>
            <button className="nav-item active">
              <span className="icon">🚨</span>
              <span>Alerts Dashboard</span>
            </button>
            <button className="nav-item" onClick={() => navigate("/users")}>
              <span className="icon">👥</span>
              <span>User Management</span>
            </button>
            <button className="nav-item" onClick={() => navigate("/monitoring")}>
              <span className="icon">🚗</span>
              <span>Live Monitoring</span>
            </button>
            <button className="nav-item" onClick={() => navigate("/trips")}>
              <span className="icon">📍</span>
              <span>Trip Management</span>
            </button>
          </div>
        </nav>
        
        <div className="sidebar-footer">
          <div className="alerts-stats">
            <div className="stat-item">
              <span className="stat-number">{alertsStats.total}</span>
              <span className="stat-label">Total</span>
            </div>
            <div className="stat-item">
              <span className="stat-number" style={{ color: '#dc2626' }}>{alertsStats.critical}</span>
              <span className="stat-label">Critical</span>
            </div>
            <div className="stat-item">
              <span className="stat-number" style={{ color: '#f59e0b' }}>{alertsStats.pending}</span>
              <span className="stat-label">Pending</span>
            </div>
          </div>
          <button 
            className="refresh-btn" 
            onClick={handleRefresh}
            disabled={loading || connectionStatus === "refreshing"}
          >
            <span className="icon">🔄</span> 
            {connectionStatus === "refreshing" ? "Refreshing..." : "Refresh All"}
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="alerts-content">
        {/* Header */}
        <header className="alerts-header">
          <div className="header-title">
            <h1>Safety Alerts Dashboard</h1>
            <p>
              Monitoring {alertsStats.total} alerts • 
              <span style={{ color: '#dc2626', fontWeight: 'bold', margin: '0 4px' }}>
                {alertsStats.critical} critical
              </span> • 
              Last updated: {formatTimeAgo(lastUpdated)}
            </p>
            {error && (
              <div className="header-error">
                ⚠️ {error}
                <button className="error-dismiss" onClick={() => setError(null)}>
                  ×
                </button>
              </div>
            )}
            {debugInfo && (
              <div className="debug-info">
                <small>Collections: {debugInfo}</small>
              </div>
            )}
          </div>
          
          <div className="header-controls">
            <div className="header-stats">
              <div className="stat-card" style={{ borderLeftColor: '#dc2626' }}>
                <div className="stat-icon">🚨</div>
                <div className="stat-info">
                  <h3 style={{ color: '#dc2626' }}>{alertsStats.critical}</h3>
                  <p>Critical</p>
                </div>
              </div>
              <div className="stat-card" style={{ borderLeftColor: '#ef4444' }}>
                <div className="stat-icon">⚠️</div>
                <div className="stat-info">
                  <h3 style={{ color: '#ef4444' }}>{alertsStats.high}</h3>
                  <p>High</p>
                </div>
              </div>
              <div className="stat-card" style={{ borderLeftColor: '#f59e0b' }}>
                <div className="stat-icon">🔄</div>
                <div className="stat-info">
                  <h3 style={{ color: '#f59e0b' }}>{alertsStats.pending}</h3>
                  <p>Pending</p>
                </div>
              </div>
              <div className="stat-card" style={{ borderLeftColor: '#10b981' }}>
                <div className="stat-icon">✅</div>
                <div className="stat-info">
                  <h3 style={{ color: '#10b981' }}>{alertsStats.resolved}</h3>
                  <p>Resolved</p>
                </div>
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
                placeholder="Search alerts by driver, vehicle, location, or message..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="search-input"
                disabled={loading}
              />
              {searchTerm && (
                <button 
                  className="clear-search" 
                  onClick={() => setSearchTerm("")}
                  aria-label="Clear search"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <div className="filter-container">
            <div className="filter-group">
              <label>Severity</label>
              <select 
                className="filter-select"
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                disabled={loading}
              >
                <option value="all">All Severities ({alerts.length})</option>
                <option value="critical">Critical ({alertsStats.critical})</option>
                <option value="high">High ({alertsStats.high})</option>
                <option value="medium">Medium ({alertsStats.medium})</option>
                <option value="low">Low ({alertsStats.low})</option>
              </select>
            </div>

            <div className="filter-group">
              <label>Type</label>
              <select 
                className="filter-select"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                disabled={loading}
              >
                <option value="all">All Types</option>
                <option value="accident">Accident</option>
                <option value="emergency">Emergency</option>
                <option value="speeding">Speeding</option>
                <option value="violation">Violation</option>
                <option value="test">Test</option>
                <option value="alert">Alert</option>
              </select>
            </div>

            <div className="filter-group">
              <label>Status</label>
              <select 
                className="filter-select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                disabled={loading}
              >
                <option value="all">All Status</option>
                <option value="pending">Pending ({alertsStats.pending})</option>
                <option value="resolved">Resolved ({alertsStats.resolved})</option>
                <option value="emergency">Emergency</option>
                <option value="test">Test</option>
              </select>
            </div>
          </div>
        </div>

        {/* Debug Console */}
        {process.env.NODE_ENV === 'development' && (
          <div className="debug-console">
            <button 
              onClick={() => {
                console.log("=== ALERTS DEBUG INFO ===");
                console.log("All Alerts:", alerts);
                console.log("Filtered Alerts:", filteredAlerts);
                console.log("Alerts Stats:", alertsStats);
                console.log("Last Updated:", lastUpdated);
                console.log("Connection Status:", connectionStatus);
                alert("Check browser console for debug info");
              }}
              className="debug-btn"
            >
              🐛 Debug Console
            </button>
            <span className="debug-info-text">
              Alerts: {alerts.length} | Filtered: {filteredAlerts.length} | 
              Critical: {alertsStats.critical} | Pending: {alertsStats.pending}
            </span>
          </div>
        )}

        {/* Main Grid */}
        <div className="alerts-grid">
          {/* Alerts List Panel */}
          <div className="alerts-list-panel">
            <div className="panel-header">
              <h3>Recent Alerts ({filteredAlerts.length})</h3>
              <div className="panel-stats">
                <span className="critical-count" style={{ color: '#dc2626' }}>
                  {filteredAlerts.filter(a => a.severity === "critical").length} critical
                </span>
                <span className="pending-count" style={{ color: '#f59e0b' }}>
                  {filteredAlerts.filter(a => a.status === "pending" || a.status === "emergency").length} pending
                </span>
              </div>
            </div>
            
            <div className="alerts-list">
              {filteredAlerts.length > 0 ? (
                filteredAlerts.map((alert) => (
                  <div 
                    key={alert.id}
                    className={`alert-card ${selectedAlert?.id === alert.id ? 'selected' : ''} ${alert.severity}`}
                    onClick={() => handleAlertSelect(alert)}
                    style={{ borderLeftColor: getSeverityColor(alert.severity) }}
                  >
                    <div className="alert-card-header">
                      <div className="alert-type-icon" style={{ backgroundColor: getTypeColor(alert.type) }}>
                        {getTypeIcon(alert.type)}
                      </div>
                      <div className="alert-driver-info">
                        <h4>{alert.driverData.name}</h4>
                        <p className="vehicle-info">{alert.driverData.vehicleInfo}</p>
                      </div>
                      <div className="alert-meta">
                        <span 
                          className="severity-badge"
                          style={{ backgroundColor: getSeverityColor(alert.severity) }}
                        >
                          {alert.severity.toUpperCase()}
                        </span>
                        <span className="alert-time">{formatTimeAgo(alert.timestamp)}</span>
                      </div>
                    </div>
                    
                    <div className="alert-card-body">
                      <div className="alert-message">
                        <strong style={{ color: getTypeColor(alert.type) }}>
                          {alert.type.toUpperCase()}:
                        </strong> {alert.message}
                      </div>
                      
                      {/* UPDATED: Show location address if available */}
                      {alert.address && alert.address !== "Location unknown" && (
                        <div className="alert-location">
                          <span className="location-icon">📍</span>
                          <span className="location-text" title={alert.address}>
                            {alert.address.length > 60 
                              ? alert.address.substring(0, 60) + '...' 
                              : alert.address}
                          </span>
                        </div>
                      )}
                      
                      <div className="alert-details">
                        {alert.data.gForce > 0 && (
                          <span className="alert-detail">
                            <span className="alert-detail-icon">💥</span>
                            {alert.data.gForce.toFixed(1)}g
                          </span>
                        )}
                        {alert.data.speed > 0 && (
                          <span className="alert-detail">
                            <span className="alert-detail-icon">🚀</span>
                            {alert.data.speed.toFixed(0)} km/h
                          </span>
                        )}
                        {alert.data.userResponse && alert.data.userResponse !== "none" && (
                          <span className="alert-detail">
                            <span className="alert-detail-icon">👤</span>
                            {alert.data.userResponse}
                          </span>
                        )}
                        {alert.data.isTest && (
                          <span className="alert-detail test">
                            <span className="alert-detail-icon">🧪</span>
                            Test Alert
                          </span>
                        )}
                      </div>
                    </div>
                    
                    <div className="alert-card-footer">
                      <span className={`status-indicator ${alert.status}`}>
                        <span className="status-dot" style={{ backgroundColor: getStatusColor(alert.status) }}></span>
                        {alert.status.toUpperCase()}
                      </span>
                      <div className="alert-actions">
                        {alert.status === "pending" && (
                          <button 
                            className="resolve-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMarkResolved(alert.id, alert.data.collection);
                            }}
                          >
                            Mark Resolved
                          </button>
                        )}
                        {alert.status === "emergency" && (
                          <button 
                            className="emergency-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMarkResolved(alert.id, alert.data.collection);
                            }}
                          >
                            Emergency Response
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="empty-state">
                  <div className="empty-icon">✅</div>
                  <h3>No alerts found</h3>
                  <p>
                    {searchTerm || severityFilter !== "all" || typeFilter !== "all" || statusFilter !== "all"
                      ? "Try adjusting your search or filters"
                      : alerts.length === 0 
                        ? "No alerts detected yet. Mobile app may not have sent any alerts."
                        : "No alerts match your current filters"
                    }
                  </p>
                  {(searchTerm || severityFilter !== "all" || typeFilter !== "all" || statusFilter !== "all") && (
                    <button 
                      className="clear-filters-btn"
                      onClick={handleClearFilters}
                    >
                      Clear All Filters
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Alert Details Panel - UPDATED with better location display */}
          <div className="alert-details-panel">
            {selectedAlert ? (
              <>
                <div className="alert-detail-header">
                  <div className="alert-detail-title">
                    <h3>Alert Details</h3>
                    <span className="alert-id">ID: {selectedAlert.id}</span>
                  </div>
                  <span 
                    className="severity-badge large"
                    style={{ backgroundColor: getSeverityColor(selectedAlert.severity) }}
                  >
                    {selectedAlert.severity.toUpperCase()}
                  </span>
                </div>
                
                <div className="alert-detail-content">
                  <div className="detail-section">
                    <h4>Alert Information</h4>
                    <div className="detail-grid">
                      <div className="detail-item">
                        <span className="detail-label">Type</span>
                        <span className="detail-value type-value" style={{ color: getTypeColor(selectedAlert.type) }}>
                          {getTypeIcon(selectedAlert.type)} {selectedAlert.type.toUpperCase()}
                        </span>
                      </div>
                      <div className="detail-item">
                        <span className="detail-label">Severity</span>
                        <span className="detail-value">
                          <span 
                            className="severity-dot" 
                            style={{ backgroundColor: getSeverityColor(selectedAlert.severity) }}
                          ></span>
                          {selectedAlert.severity.toUpperCase()}
                        </span>
                      </div>
                      <div className="detail-item">
                        <span className="detail-label">Status</span>
                        <span className="detail-value">
                          <span 
                            className="status-dot" 
                            style={{ backgroundColor: getStatusColor(selectedAlert.status) }}
                          ></span>
                          {selectedAlert.status.toUpperCase()}
                        </span>
                      </div>
                      <div className="detail-item">
                        <span className="detail-label">Time</span>
                        <span className="detail-value">{formatDateTime(selectedAlert.timestamp)}</span>
                      </div>
                      <div className="detail-item">
                        <span className="detail-label">Time Ago</span>
                        <span className="detail-value">{formatTimeAgo(selectedAlert.timestamp)}</span>
                      </div>
                      <div className="detail-item">
                        <span className="detail-label">Collection</span>
                        <span className="detail-value">{selectedAlert.data.collection}</span>
                      </div>
                    </div>
                  </div>

                  <div className="detail-section">
                    <h4>Driver Information</h4>
                    <div className="driver-info-card">
                      <div className="driver-avatar">
                        {selectedDriver.profileImage ? (
                          <img 
                            src={selectedDriver.profileImage} 
                            alt={selectedDriver.name}
                            onError={(e) => {
                              e.target.style.display = 'none';
                              e.target.nextElementSibling.style.display = 'flex';
                            }}
                          />
                        ) : null}
                        <div 
                          className="avatar-placeholder"
                          style={{ display: selectedDriver.profileImage ? 'none' : 'flex' }}
                        >
                          {selectedDriver.name?.charAt(0)?.toUpperCase() || '?'}
                        </div>
                      </div>
                      <div className="driver-details">
                        <h4>{selectedDriver.name}</h4>
                        <p><strong>Driver ID:</strong> {selectedAlert.driverId || "Unknown"}</p>
                        <p><strong>Vehicle:</strong> {selectedDriver.vehicleInfo}</p>
                        <p><strong>License:</strong> {selectedDriver.licenseNumber}</p>
                        <p><strong>Phone:</strong> {selectedDriver.phone}</p>
                        <p><strong>Email:</strong> {selectedDriver.email}</p>
                        <p><strong>Status:</strong> {selectedDriver.isOnline ? "🟢 Online" : "🔴 Offline"}</p>
                       
                      </div>
                    </div>
                  </div>

                  <div className="detail-section">
                    <h4>Alert Message</h4>
                    <div className="alert-message-box">
                      <p>{selectedAlert.message}</p>
                      {selectedAlert.data.isTest && (
                        <div className="test-alert-banner">
                          🧪 This is a test alert generated from the mobile app
                        </div>
                      )}
                    </div>
                  </div>

                  {/* UPDATED: Location Information Section */}
                  {(selectedAlert.address || selectedAlert.location) && (
                    <div className="detail-section">
                      <h4>Location Information</h4>
                      <div className="location-info">
                        {selectedAlert.address && selectedAlert.address !== "Location unknown" && (
                          <div className="location-address">
                            <strong>Address:</strong>
                            <p className="address-text">{selectedAlert.address}</p>
                          </div>
                        )}
                        
                        {selectedAlert.location && (
                          <div className="location-coords">
                            <strong>Coordinates:</strong>
                            <p>
                              {selectedAlert.location.lat.toFixed(6)}, {selectedAlert.location.lng.toFixed(6)}
                              {selectedAlert.data.accuracy && (
                                <span className="accuracy-badge">
                                  ±{selectedAlert.data.accuracy.toFixed(1)}m
                                </span>
                              )}
                            </p>
                          </div>
                        )}
                        
                        {/* Additional geofence info */}
                        {selectedAlert.data.geofenceName && (
                          <div className="geofence-info">
                            <strong>Geofence:</strong>
                            <p>{selectedAlert.data.geofenceName}</p>
                          </div>
                        )}
                        
                        {selectedAlert.data.zone && (
                          <div className="zone-info">
                            <strong>Zone:</strong>
                            <p>{selectedAlert.data.zone}</p>
                          </div>
                        )}
                        
                        <button 
                          className="view-map-btn"
                          onClick={() => handleViewOnMap(selectedAlert)}
                        >
                          📍 View on Google Maps
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="detail-section">
                    <h4>Sensor Data</h4>
                    <div className="metrics-grid">
                      {selectedAlert.data.gForce > 0 && (
                        <div className="metric-card">
                          <div className="metric-icon">💥</div>
                          <div className="metric-info">
                            <span className="metric-value">
                              {selectedAlert.data.gForce.toFixed(1)}g
                            </span>
                            <span className="metric-label">Impact Force</span>
                            <small style={{ color: selectedAlert.data.gForce > 3.5 ? '#dc2626' : '#f59e0b' }}>
                              {selectedAlert.data.gForce > 3.5 ? 'Accident threshold exceeded' : 'Normal range'}
                            </small>
                          </div>
                        </div>
                      )}
                      {selectedAlert.data.speed > 0 && (
                        <div className="metric-card">
                          <div className="metric-icon">🚀</div>
                          <div className="metric-info">
                            <span 
                              className="metric-value" 
                              style={{ color: selectedAlert.data.speed > 85 ? '#ef4444' : '#10b981' }}
                            >
                              {selectedAlert.data.speed.toFixed(0)} km/h
                            </span>
                            <span className="metric-label">Speed</span>
                            <small style={{ color: selectedAlert.data.speed > 85 ? '#ef4444' : '#10b981' }}>
                              {selectedAlert.data.speed > 85 ? 'Speeding detected' : 'Normal speed'}
                            </small>
                          </div>
                        </div>
                      )}
                      {selectedAlert.data.soundLevel > 0 && (
                        <div className="metric-card">
                          <div className="metric-icon">🔊</div>
                          <div className="metric-info">
                            <span className="metric-value">
                              {selectedAlert.data.soundLevel} dB
                            </span>
                            <span className="metric-label">Sound Level</span>
                            <small style={{ color: selectedAlert.data.soundLevel > 80 ? '#ef4444' : '#10b981' }}>
                              {selectedAlert.data.soundLevel > 80 ? 'Loud noise detected' : 'Normal level'}
                            </small>
                          </div>
                        </div>
                      )}
                      {selectedAlert.data.orientation && (
                        <div className="metric-card">
                          <div className="metric-icon">📱</div>
                          <div className="metric-info">
                            <span className="metric-value">
                              X:{selectedAlert.data.orientation.x?.toFixed(2) || 0}
                            </span>
                            <span className="metric-label">Orientation</span>
                            <small>Y:{selectedAlert.data.orientation.y?.toFixed(2) || 0}</small>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="detail-section">
                    <h4>Response Information</h4>
                    <div className="response-info">
                      <div className="response-item">
                        <span className="response-label">Driver Response:</span>
                        <span className="response-value">
                          {selectedAlert.data.userResponse === "safe" ? "✅ Safe" :
                           selectedAlert.data.userResponse === "no_response" ? "🚨 No Response" :
                           selectedAlert.data.userResponse === "help" ? "🆘 Needs Help" :
                           selectedAlert.data.userResponse === "test" ? "🧪 Test Response" :
                           "⏳ Waiting for response"}
                        </span>
                      </div>
                      {selectedAlert.data.responseTime && (
                        <div className="response-item">
                          <span className="response-label">Response Time:</span>
                          <span className="response-value">{formatDateTime(selectedAlert.data.responseTime)}</span>
                        </div>
                      )}
                      {selectedAlert.data.impactDetected && (
                        <div className="response-item">
                          <span className="response-label">Impact Detected:</span>
                          <span className="response-value" style={{ color: '#ef4444' }}>✅ Yes</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="detail-section">
                    <h4>Actions</h4>
                    <div className="action-buttons">
                      {(selectedAlert.status === "pending" || selectedAlert.status === "emergency") && (
                        <button 
                          className="action-btn resolve"
                          onClick={() => handleMarkResolved(selectedAlert.id, selectedAlert.data.collection)}
                        >
                          ✅ Mark as Resolved
                        </button>
                      )}
                      {(selectedAlert.address || selectedAlert.location) && (
                        <button 
                          className="action-btn map"
                          onClick={() => handleViewOnMap(selectedAlert)}
                        >
                          🗺️ View Location
                        </button>
                      )}
                  
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="no-selection">
                <div className="selection-icon">👆</div>
                <h3>Select an Alert</h3>
                <p>Click on an alert from the list to view detailed information</p>
                <div className="selection-hint">
                  <small>Total: {alerts.length} alerts</small>
                  <small style={{ color: '#dc2626' }}>Critical: {alertsStats.critical}</small>
                  <small style={{ color: '#f59e0b' }}>Pending: {alertsStats.pending}</small>
                  <small style={{ color: '#10b981' }}>Resolved: {alertsStats.resolved}</small>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="alerts-footer">
          <div className="system-info">
            <span className="info-item">
              <strong>Status:</strong> {getConnectionStatusDisplay().text}
            </span>
            <span className="info-item">
              <strong>Updated:</strong> {formatTimeAgo(lastUpdated)}
            </span>
            <span className="info-item">
              <strong>Total Alerts:</strong> {alertsStats.total}
            </span>
            <span className="info-item">
              <strong>Critical:</strong> <span style={{ color: '#dc2626' }}>{alertsStats.critical}</span> | 
              <strong> Pending:</strong> <span style={{ color: '#f59e0b' }}>{alertsStats.pending}</span>
            </span>
          </div>
          <div className="auto-refresh">
            <span>Real-time monitoring {connectionStatus === "connected" ? "active" : "connecting..."}</span>
            <button 
              className="refresh-btn small"
              onClick={handleRefresh}
              disabled={loading || connectionStatus === "refreshing"}
            >
              🔄 Refresh
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}