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
  where
} from "firebase/firestore";
import { db } from "../firebaseConfig";
import { GoogleMap, LoadScript, Marker, InfoWindow } from '@react-google-maps/api';
import "./LiveMonitoring.css";

// Your Google Maps API Key - Replace with your actual API key
const GOOGLE_MAPS_API_KEY = "YOUR_GOOGLE_MAPS_API_KEY";

// Global cache for better performance
const GLOBAL_DRIVER_CACHE = new Map();
const CACHE_DURATION = 30 * 60 * 1000; // 30 minutes cache

export default function LiveMonitoring() {
  const navigate = useNavigate();
  
  // Refs for unsubscribing listeners
  const unsubscribeRefs = useRef([]);

  const [drivers, setDrivers] = useState([]);
  const [filteredDrivers, setFilteredDrivers] = useState([]);
  const [activeTrips, setActiveTrips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedDriver, setSelectedDriver] = useState(null);
  const [mapView, setMapView] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(new Date());
  const [connectionStatus, setConnectionStatus] = useState("connecting");
  const [debugInfo, setDebugInfo] = useState("");
  const [selectedMarker, setSelectedMarker] = useState(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);

  // Google Maps configuration
  const mapContainerStyle = {
    width: '100%',
    height: '100%',
    borderRadius: '8px'
  };

  // Center on Pakistan
  const center = {
    lat: 30.3753,
    lng: 69.3451
  };

  // Map options
  const mapOptions = {
    zoomControl: true,
    tilt: 0,
    gestureHandling: "greedy",
    mapTypeId: "roadmap",
    streetViewControl: true,
    fullscreenControl: true,
    mapTypeControl: true,
    zoom: 6,
    styles: [
      {
        featureType: "poi",
        elementType: "labels",
        stylers: [{ visibility: "off" }]
      },
      {
        featureType: "transit",
        elementType: "labels",
        stylers: [{ visibility: "off" }]
      }
    ]
  };

  // FIXED: Enhanced driver data fetching - Matches TripManagement
  const getDriverData = useCallback(async (driverId) => {
    if (!driverId || driverId === "unknown" || driverId === "null" || driverId === "undefined") {
      return {
        name: "Unknown Driver",
        profileImage: null,
        vehicleInfo: "Unknown Vehicle",
        licenseNumber: "N/A",
        phone: "N/A",
        email: "N/A",
        isOnline: false,
        role: "unknown"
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
      // Try multiple collections (same as TripManagement)
      const collectionsToTry = ["users", "Users", "drivers", "Drivers", "drivers_data"];
      
      for (const collectionName of collectionsToTry) {
        try {
          const userDoc = await getDoc(doc(db, collectionName, driverId));
          if (userDoc.exists()) {
            const data = userDoc.data();
            
            // Extract name using same logic as TripManagement
            let name = "Unknown Driver";
            if (data.name) name = data.name;
            else if (data.fullName) name = data.fullName;
            else if (data.firstName || data.lastName) {
              name = `${data.firstName || ''} ${data.lastName || ''}`.trim();
            }
            else if (data.username) name = data.username;
            else if (data.email) name = data.email.split('@')[0];
            else name = `Driver ${driverId.substring(0, 6)}`;
            
            const driverData = {
              id: driverId,
              name: name,
              profileImage: data.profileImage || data.photoURL || data.profileImageUrl || null,
              vehicleInfo: data.vehicleType || data.vehicleModel || data.vehicle || 
                         data.carModel || data.carInfo || data.vehicleNumber || "Unknown Vehicle",
              licenseNumber: data.driverLicense || data.licenseNumber || 
                           data.license || data.licensePlate || "N/A",
              phone: data.phoneNumber || data.phone || data.mobile || data.contactNumber || "N/A",
              email: data.email || "N/A",
              isOnline: data.isOnline || data.status === "online" || false,
              role: data.role || data.userType || "driver",
              lastSeen: data.lastSeen || data.lastLogin || data.lastActive || null,
              accountStatus: data.accountStatus || data.status || "active",
              rating: data.rating || data.driverRating || 0,
              totalTrips: data.totalTrips || data.tripCount || 0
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
        id: driverId,
        name: `Driver (${driverId.substring(0, 6)})`,
        profileImage: null,
        vehicleInfo: "Unknown Vehicle",
        licenseNumber: "N/A",
        phone: "N/A",
        email: "N/A",
        isOnline: false,
        role: "driver",
        accountStatus: "unknown"
      };
      
      GLOBAL_DRIVER_CACHE.set(cacheKey, { data: defaultData, timestamp: now });
      return defaultData;
      
    } catch (error) {
      console.error("Error fetching driver data:", error);
      return {
        id: driverId,
        name: "Error Loading Driver",
        profileImage: null,
        vehicleInfo: "Unknown",
        licenseNumber: "N/A",
        phone: "N/A",
        email: "N/A",
        isOnline: false,
        role: "unknown"
      };
    }
  }, []);

  // FIXED: Enhanced trip processing - Matches TripManagement
  const processTrips = useCallback(async (docs) => {
    if (isProcessing) return [];
    
    setIsProcessing(true);
    const processedTrips = [];
    let processedCount = 0;
    
    try {
      for (const doc of docs) {
        try {
          const data = doc.data();
          const tripId = doc.id;
          
          // Get driver ID from various possible fields
          const driverId = data.driverId || data.userId || data.userID || 
                          data.driverID || data.uid || data.driverUid || "unknown";
          
          // Get driver data
          const driverData = await getDriverData(driverId);
          
          // Parse dates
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
            console.warn("Error parsing dates for trip:", tripId, e);
            startTime = new Date();
            endTime = null;
          }

          // Check if trip is active
          const isActive = !endTime && data.status !== "cancelled" && data.status !== "completed";
          
          // Calculate current duration for active trips
          let currentDuration = 0;
          if (isActive && startTime) {
            currentDuration = Math.floor((new Date() - startTime) / 1000);
          }
          
          // Get current location
          let currentLocation = data.currentLocation || data.location || data.currentPosition || null;
          
          // Parse location
          if (currentLocation) {
            if (currentLocation.latitude !== undefined && currentLocation.longitude !== undefined) {
              currentLocation = {
                lat: currentLocation.latitude,
                lng: currentLocation.longitude
              };
            } else if (currentLocation.lat !== undefined && currentLocation.lng !== undefined) {
              // Already in correct format
            } else if (Array.isArray(currentLocation) && currentLocation.length >= 2) {
              currentLocation = {
                lat: currentLocation[1],
                lng: currentLocation[0]
              };
            } else {
              currentLocation = null;
            }
          }
          
          // Get current speed
          const currentSpeed = parseFloat(data.currentSpeed) || 
                              parseFloat(data.speed) || 
                              parseFloat(data.avgSpeed) || 0;
          
          // Check for violations
          const isSpeeding = currentSpeed > 85;
          const hardBrakes = parseInt(data.hardBrakes) || 
                            parseInt(data.harshBraking) || 0;
          const rapidAccels = parseInt(data.rapidAccelerations) || 
                             parseInt(data.rapidAccels) || 0;
          const hasViolations = isSpeeding || hardBrakes > 0 || rapidAccels > 0 || 
                               (data.violations && data.violations.length > 0);
          
          // Calculate safety score
          let safetyScore = 100;
          if (isSpeeding) safetyScore -= 20;
          if (hardBrakes > 2) safetyScore -= 10 * Math.min(hardBrakes, 5);
          if (rapidAccels > 2) safetyScore -= 10 * Math.min(rapidAccels, 5);
          safetyScore = Math.max(0, Math.min(100, safetyScore));
          
          const trip = {
            id: tripId,
            driverId: driverId,
            driverName: driverData.name,
            driverData: driverData,
            startTime: startTime,
            endTime: endTime,
            duration: data.duration || currentDuration,
            distance: parseFloat(data.distance) || parseFloat(data.tripDistance) || 0,
            currentSpeed: currentSpeed,
            avgSpeed: parseFloat(data.avgSpeed) || 0,
            maxSpeed: parseFloat(data.maxSpeed) || 0,
            currentLocation: currentLocation,
            status: data.status || (isActive ? "active" : "completed"),
            isActive: isActive,
            hasViolations: hasViolations,
            isSpeeding: isSpeeding,
            safetyScore: safetyScore,
            hardBrakes: hardBrakes,
            rapidAccels: rapidAccels,
            violations: data.violations || [],
            route: data.routeCoordinates || data.route || [],
            fuelLevel: data.fuelLevel || data.fuel || 0,
            batteryLevel: data.batteryLevel || data.battery || 0
          };
          
          processedTrips.push(trip);
          
          // Update progress
          processedCount++;
          if (docs.length > 10) {
            const progress = Math.floor((processedCount / docs.length) * 100);
            setLoadingProgress(progress);
          }
          
        } catch (error) {
          console.error("Error processing trip:", doc.id, error);
        }
      }
    } finally {
      setIsProcessing(false);
    }
    
    return processedTrips;
  }, [getDriverData, isProcessing]);

  // Setup real-time listeners - Enhanced to match TripManagement
  useEffect(() => {
    const setupListeners = async () => {
      console.log("🚀 Setting up Live Monitoring listeners...");
      setLoading(true);
      setConnectionStatus("connecting");
      
      // Clean up previous listeners
      unsubscribeRefs.current.forEach(unsubscribe => {
        if (unsubscribe && typeof unsubscribe === "function") {
          unsubscribe();
        }
      });
      unsubscribeRefs.current = [];

      let listenersCompleted = 0;
      let listenerErrors = [];
      let debugMessages = [];

      const checkAllListenersReady = () => {
        listenersCompleted++;
        console.log(`Listeners ready: ${listenersCompleted}/3`);
        
        if (listenersCompleted >= 3) {
          setDebugInfo(debugMessages.join(' | '));
          
          if (listenerErrors.length > 0) {
            console.warn("Some listeners had issues:", listenerErrors);
            setError(`${listenerErrors.length} listener(s) had issues.`);
          } else {
            setError(null);
          }
          
          setConnectionStatus("connected");
          setLoading(false);
          setLastUpdated(new Date());
        }
      };

      try {
        // 1. Listen to ALL users to get drivers - ENHANCED
        console.log("🔍 Setting up users listener...");
        try {
          const usersQuery = query(
            collection(db, "users"),
            orderBy("createdAt", "desc"),
            limit(100)
          );

          const unsubscribeUsers = onSnapshot(
            usersQuery,
            async (snapshot) => {
              try {
                console.log(`📊 Users snapshot: ${snapshot.docs.length} total users`);
                
                const allUsersData = await Promise.all(
                  snapshot.docs.map(async (docSnap) => {
                    const data = docSnap.data();
                    const userId = docSnap.id;
                    
                    // Determine if this is a driver
                    const isDriver = data.role === "driver" || 
                                    data.userType === "driver" || 
                                    data.vehicleType || 
                                    data.driverProfile ||
                                    data.licenseNumber ||
                                    data.driverLicense;
                    
                    if (!isDriver) return null;
                    
                    // Extract name using same logic as TripManagement
                    let name = "Unknown Driver";
                    if (data.name) name = data.name;
                    else if (data.fullName) name = data.fullName;
                    else if (data.firstName || data.lastName) {
                      name = `${data.firstName || ''} ${data.lastName || ''}`.trim();
                    }
                    else if (data.username) name = data.username;
                    else if (data.email) name = data.email.split('@')[0];
                    
                    return {
                      id: userId,
                      name: name,
                      profileImage: data.profileImage || data.photoURL || null,
                      vehicleInfo: data.vehicleType || data.vehicleModel || data.vehicle || 
                                 data.carModel || data.carInfo || "Unknown Vehicle",
                      licenseNumber: data.driverLicense || data.licenseNumber || 
                                   data.license || data.licensePlate || "N/A",
                      phone: data.phoneNumber || data.phone || data.mobile || data.contactNumber || "N/A",
                      email: data.email || "N/A",
                      isOnline: data.isOnline || data.status === "online" || false,
                      lastSeen: data.lastSeen || data.lastLogin || null,
                      accountStatus: data.accountStatus || "active",
                      role: data.role || data.userType || "driver",
                      rating: data.rating || 0,
                      totalTrips: data.totalTrips || 0
                    };
                  })
                );

                // Filter out null values (non-drivers)
                const driversData = allUsersData.filter(user => user !== null);
                console.log(`👥 Found ${driversData.length} drivers out of ${snapshot.docs.length} users`);
                debugMessages.push(`${driversData.length} drivers found`);
                
                setDrivers(driversData);
                checkAllListenersReady();
              } catch (error) {
                console.error("❌ Error processing users:", error);
                listenerErrors.push(`Users: ${error.message}`);
                debugMessages.push(`Users error`);
                checkAllListenersReady();
              }
            },
            (error) => {
              console.error("❌ Users listener error:", error);
              listenerErrors.push(`Users: ${error.message}`);
              debugMessages.push(`Users listener error`);
              checkAllListenersReady();
            }
          );

          unsubscribeRefs.current.push(unsubscribeUsers);
        } catch (error) {
          console.error("Failed to setup users listener:", error);
          listenerErrors.push(`Users setup: ${error.message}`);
          debugMessages.push(`Failed to setup users listener`);
          checkAllListenersReady();
        }

        // 2. Listen to active trips - ENHANCED
        console.log("📍 Setting up trips listener...");
        try {
          // Find trips collection
          let tripsCollectionName = "trips";
          const collectionsToCheck = ["trips", "Trips", "trip_logs", "TripLogs", "trip_data", "trip_records"];
          
          for (const col of collectionsToCheck) {
            try {
              const testQuery = query(collection(db, col), limit(1));
              const testSnapshot = await getDocs(testQuery);
              if (!testSnapshot.empty) {
                tripsCollectionName = col;
                console.log(`✅ Found trips in collection: ${col}`);
                break;
              }
            } catch (e) {
              continue;
            }
          }

          console.log(`Using trips collection: ${tripsCollectionName}`);
          
          // Get ALL trips (we'll filter active ones)
          const tripsQuery = query(
            collection(db, tripsCollectionName),
            orderBy("startTime", "desc"),
            limit(100)
          );

          const unsubscribeTrips = onSnapshot(
            tripsQuery,
            async (snapshot) => {
              try {
                console.log(`📍 Trips snapshot: ${snapshot.docs.length} total trips`);
                
                if (snapshot.empty) {
                  console.log(`No trips found in ${tripsCollectionName}`);
                  debugMessages.push(`No trips found`);
                  setActiveTrips([]);
                  checkAllListenersReady();
                  return;
                }

                const tripsData = await processTrips(snapshot.docs);
                
                // Filter for active trips only
                const activeTripsData = tripsData.filter(trip => trip.isActive);
                console.log(`📍 Found ${activeTripsData.length} active trips out of ${tripsData.length} total`);
                debugMessages.push(`${activeTripsData.length} active trips`);
                
                setActiveTrips(activeTripsData);
                checkAllListenersReady();
              } catch (error) {
                console.error(`❌ Error processing trips:`, error);
                listenerErrors.push(`Trips: ${error.message}`);
                debugMessages.push(`Trips error`);
                checkAllListenersReady();
              }
            },
            (error) => {
              console.error(`❌ Trips listener error:`, error);
              listenerErrors.push(`Trips: ${error.message}`);
              debugMessages.push(`Trips listener error`);
              checkAllListenersReady();
            }
          );

          unsubscribeRefs.current.push(unsubscribeTrips);
        } catch (error) {
          console.error("Failed to setup trips listener:", error);
          listenerErrors.push(`Trips setup: ${error.message}`);
          debugMessages.push(`Failed to setup trips listener`);
          checkAllListenersReady();
        }

        // 3. Listen to drivers collection as backup
        console.log("🚗 Setting up drivers collection listener...");
        try {
          const driversQuery = query(
            collection(db, "drivers"),
            limit(50)
          );

          const unsubscribeDrivers = onSnapshot(
            driversQuery,
            async (snapshot) => {
              try {
                if (snapshot.empty) {
                  console.log("No drivers in drivers collection");
                  checkAllListenersReady();
                  return;
                }

                console.log(`📊 Drivers collection: ${snapshot.docs.length} drivers`);
                const driversData = await Promise.all(
                  snapshot.docs.map(async (docSnap) => {
                    const data = docSnap.data();
                    const driverId = docSnap.id;
                    
                    return {
                      id: driverId,
                      name: data.name || data.fullName || `Driver ${driverId.substring(0, 6)}`,
                      profileImage: data.profileImage || data.photoURL || null,
                      vehicleInfo: data.vehicleType || data.vehicleModel || data.vehicle || "Unknown Vehicle",
                      licenseNumber: data.licenseNumber || data.driverLicense || "N/A",
                      phone: data.phone || data.phoneNumber || "N/A",
                      email: data.email || "N/A",
                      isOnline: data.isOnline || false,
                      lastSeen: data.lastSeen || null,
                      accountStatus: data.status || "active",
                      role: "driver"
                    };
                  })
                );

                // Merge with existing drivers
                setDrivers(prevDrivers => {
                  const merged = [...prevDrivers];
                  driversData.forEach(driver => {
                    const existingIndex = merged.findIndex(d => d.id === driver.id);
                    if (existingIndex >= 0) {
                      merged[existingIndex] = { ...merged[existingIndex], ...driver };
                    } else {
                      merged.push(driver);
                    }
                  });
                  return merged;
                });
                
                debugMessages.push(`+${driversData.length} from drivers collection`);
                checkAllListenersReady();
              } catch (error) {
                console.error("Error processing drivers collection:", error);
                checkAllListenersReady();
              }
            },
            (error) => {
              console.log("Drivers collection not accessible:", error.message);
              checkAllListenersReady();
            }
          );

          unsubscribeRefs.current.push(unsubscribeDrivers);
        } catch (error) {
          console.log("Could not setup drivers collection listener");
          checkAllListenersReady();
        }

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
      console.log("🧹 Cleaning up listeners...");
      unsubscribeRefs.current.forEach(unsubscribe => {
        if (unsubscribe && typeof unsubscribe === "function") {
          unsubscribe();
        }
      });
      unsubscribeRefs.current = [];
      clearInterval(refreshInterval);
    };
  }, [getDriverData, processTrips]);

  // Update drivers with trip information
  useEffect(() => {
    if (drivers.length > 0 && activeTrips.length > 0) {
      const updatedDrivers = drivers.map(driver => {
        const driverTrip = activeTrips.find(trip => trip.driverId === driver.id);
        if (driverTrip) {
          return {
            ...driver,
            isOnTrip: true,
            isOnline: true,
            currentSpeed: driverTrip.currentSpeed,
            currentLocation: driverTrip.currentLocation,
            safetyScore: driverTrip.safetyScore,
            hasViolations: driverTrip.hasViolations,
            isSpeeding: driverTrip.isSpeeding,
            currentTrip: driverTrip,
            tripStartTime: driverTrip.startTime,
            tripDuration: driverTrip.duration
          };
        }
        return {
          ...driver,
          isOnTrip: false,
          currentTrip: null
        };
      });
      setDrivers(updatedDrivers);
    }
  }, [drivers, activeTrips]);

  // Filter drivers based on search and filters
  useEffect(() => {
    let filtered = [...drivers];

    // Apply search filter - Enhanced to match TripManagement
    if (searchTerm.trim()) {
      const searchLower = searchTerm.toLowerCase().trim();
      filtered = filtered.filter(driver =>
        (driver.name?.toLowerCase() || '').includes(searchLower) ||
        (driver.vehicleInfo?.toLowerCase() || '').includes(searchLower) ||
        (driver.licenseNumber?.toLowerCase() || '').includes(searchLower) ||
        (driver.phone?.toLowerCase() || '').includes(searchLower) ||
        (driver.email?.toLowerCase() || '').includes(searchLower) ||
        (driver.id?.toLowerCase() || '').includes(searchLower)
      );
    }

    // Apply status filter
    if (statusFilter !== "all") {
      filtered = filtered.filter(driver => {
        if (statusFilter === "online") return driver.isOnline;
        if (statusFilter === "offline") return !driver.isOnline;
        if (statusFilter === "active") return driver.isOnTrip;
        if (statusFilter === "violation") {
          const driverTrip = activeTrips.find(trip => trip.driverId === driver.id);
          return driverTrip?.hasViolations || false;
        }
        return true;
      });
    }

    setFilteredDrivers(filtered);
  }, [drivers, searchTerm, statusFilter, activeTrips]);

  // Generate map markers for Google Maps
  const getMapMarkers = () => {
    const driversOnTrip = drivers.filter(driver => driver.isOnTrip && driver.currentLocation);
    
    if (driversOnTrip.length === 0) {
      return [];
    }

    return driversOnTrip.map((driver) => {
      let position = driver.currentLocation;
      
      // If no real location, use driver ID to generate consistent position
      if (!position) {
        // Use driver ID to generate a consistent position within Pakistan
        const hash = driver.id.split('').reduce((a, b) => a + b.charCodeAt(0), 0);
        position = {
          lat: 30.3753 + (hash % 10) * 0.1,
          lng: 69.3451 + ((hash * 2) % 10) * 0.1
        };
      }
      
      return {
        id: driver.id,
        name: driver.name,
        position: position,
        speed: driver.currentSpeed || 0,
        isSpeeding: driver.isSpeeding || false,
        vehicleType: driver.vehicleInfo,
        phone: driver.phone,
        licenseNumber: driver.licenseNumber,
        safetyScore: driver.safetyScore || 100,
        driverData: driver
      };
    });
  };

  // Handle marker click
  const handleMarkerClick = (marker) => {
    setSelectedMarker(marker);
    // Find and select the corresponding driver
    const driver = drivers.find(d => d.id === marker.id);
    if (driver) {
      setSelectedDriver(driver);
    }
  };

  // Handle map load
  const handleMapLoad = (map) => {
    setMapLoaded(true);
    console.log("Google Maps loaded successfully");
  };

  // Get marker color based on speed and safety
  const getMarkerColor = (speed, safetyScore) => {
    const s = parseFloat(speed || 0);
    if (s > 100) return "#dc2626"; // Red for dangerous speed
    if (s > 85) return "#ef4444"; // Orange-red for speeding
    if (s > 70) return "#f59e0b"; // Orange for moderate speed
    if (s > 40) return "#10b981"; // Green for good speed
    return "#3b82f6"; // Blue for slow/normal
  };

  // Utility functions - Matching TripManagement
  const formatTime = (date) => {
    if (!date) return "N/A";
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return "Invalid";
      return d.toLocaleTimeString([], { 
        hour: '2-digit', 
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      });
    } catch {
      return "Invalid";
    }
  };

  const formatTimeAgo = (date) => {
    if (!date) return "Never";
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return "Invalid";
      const now = new Date();
      const diff = Math.floor((now - d) / 1000);
      
      if (diff < 60) return "Just now";
      if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
      if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
      if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
      return d.toLocaleDateString();
    } catch {
      return "Invalid";
    }
  };

  const formatDuration = (seconds) => {
    if (!seconds || isNaN(seconds)) return "0m";
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hrs > 0) return `${hrs}h ${mins}m`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  };

  const formatDistance = (km) => {
    const distance = parseFloat(km || 0);
    if (isNaN(distance)) return "0 km";
    if (distance < 1) return `${(distance * 1000).toFixed(0)} m`;
    return `${distance.toFixed(2)} km`;
  };

  const getSpeedColor = (speed) => {
    const s = parseFloat(speed || 0);
    if (s > 100) return "#dc2626";
    if (s > 85) return "#ef4444";
    if (s > 70) return "#f59e0b";
    if (s > 40) return "#10b981";
    return "#3b82f6";
  };

  const getSafetyScoreColor = (score) => {
    const s = parseInt(score || 100);
    if (s >= 90) return "#10b981";
    if (s >= 70) return "#3b82f6";
    if (s >= 50) return "#f59e0b";
    return "#ef4444";
  };

  // Handle driver selection
  const handleDriverSelect = (driver) => {
    setSelectedDriver(driver);
  };

  // Handle refresh
  const handleRefresh = () => {
    console.log("🔄 Manual refresh triggered");
    setLoading(true);
    setConnectionStatus("refreshing");
    // Clear cache
    GLOBAL_DRIVER_CACHE.clear();
    // Reload page to reset everything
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

  // Get driver statistics
  const getDriverStats = () => {
    const onlineCount = drivers.filter(d => d.isOnline).length;
    const onTripCount = drivers.filter(d => d.isOnTrip).length;
    const speedingCount = activeTrips.filter(t => t.isSpeeding).length;
    const violationCount = activeTrips.filter(t => t.hasViolations).length;
    
    return {
      onlineCount,
      onTripCount,
      speedingCount,
      violationCount,
      total: drivers.length
    };
  };

  if (loading && drivers.length === 0) {
    return (
      <div className="live-monitoring-container">
        <div className="live-monitoring-content">
          <div className="loading-container">
            <div className="loading-spinner"></div>
            <p>Initializing Live Monitoring...</p>
            <div className="loading-progress">
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${loadingProgress}%` }}></div>
              </div>
              <div className="progress-text">{loadingProgress}%</div>
            </div>
            <div className="loading-details">
              <small>Connecting to Firestore...</small>
              <div className="connection-status-indicator">
                <span className="status-dot connecting"></span>
                Loading driver data...
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="live-monitoring-container">
      {/* Sidebar */}
      <div className="sidebar">
        <div className="sidebar-header">
          <div className="logo-container">
            <div className="logo">🚗</div>
            <div>
              <h2>DriveMate AI</h2>
              <p className="sidebar-subtitle">Live Monitoring</p>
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
            <button className="nav-item" onClick={() => navigate("/alerts")}>
              <span className="icon">🚨</span>
              <span>Alerts Dashboard</span>
            </button>
            <button className="nav-item" onClick={() => navigate("/users")}>
              <span className="icon">👥</span>
              <span>User Management</span>
            </button>
            <button className="nav-item active">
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
          <div className="monitoring-stats">
            <div className="stat-item">
              <span className="stat-number">{getDriverStats().onTripCount}</span>
              <span className="stat-label">On Trip</span>
            </div>
            <div className="stat-item">
              <span className="stat-number">{getDriverStats().onlineCount}</span>
              <span className="stat-label">Online</span>
            </div>
            <div className="stat-item">
              <span className="stat-number">{getDriverStats().speedingCount}</span>
              <span className="stat-label">Speeding</span>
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
      <div className="live-monitoring-content">
        {/* Header */}
        <header className="monitoring-header">
          <div className="header-title">
            <h1>Live Monitoring Dashboard</h1>
            <p>
              Tracking {getDriverStats().total} drivers • 
              {getDriverStats().onlineCount} online • 
              {getDriverStats().onTripCount} on trips • 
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
                <small>Debug: {debugInfo}</small>
              </div>
            )}
          </div>
          
          <div className="header-controls">
            <div className="view-toggle">
              <button 
                className={`toggle-btn ${mapView ? 'active' : ''}`}
                onClick={() => setMapView(true)}
                disabled={loading}
              >
                <span className="icon">🗺️</span> Map View
              </button>
              <button 
                className={`toggle-btn ${!mapView ? 'active' : ''}`}
                onClick={() => setMapView(false)}
                disabled={loading}
              >
                <span className="icon">📋</span> Details View
              </button>
            </div>
            
            <div className="header-stats">
              <div className="stat-card">
                <div className="stat-icon">🚗</div>
                <div className="stat-info">
                  <h3>{getDriverStats().total}</h3>
                  <p>Total Drivers</p>
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-icon">🟢</div>
                <div className="stat-info">
                  <h3>{getDriverStats().onlineCount}</h3>
                  <p>Online</p>
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-icon">📍</div>
                <div className="stat-info">
                  <h3>{getDriverStats().onTripCount}</h3>
                  <p>On Trip</p>
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-icon">🚨</div>
                <div className="stat-info">
                  <h3>{getDriverStats().speedingCount}</h3>
                  <p>Speeding</p>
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
                placeholder="Search drivers by name, vehicle, phone, license, or ID..."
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
              <label>Status Filter</label>
              <select 
                className="filter-select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                disabled={loading}
              >
                <option value="all">All Drivers ({drivers.length})</option>
                <option value="online">Online ({drivers.filter(d => d.isOnline).length})</option>
                <option value="active">On Trip ({drivers.filter(d => d.isOnTrip).length})</option>
                <option value="offline">Offline ({drivers.filter(d => !d.isOnline).length})</option>
                <option value="violation">Violations ({activeTrips.filter(t => t.hasViolations).length})</option>
              </select>
            </div>
          </div>
        </div>

        {/* Main Grid */}
        <div className="monitoring-grid">
          {/* Drivers Panel - Enhanced to match TripManagement style */}
          <div className="drivers-panel">
            <div className="panel-header">
              <h3>Active Drivers ({filteredDrivers.length})</h3>
              <div className="panel-stats">
                <span className="online-count" style={{ color: '#10B981' }}>
                  {filteredDrivers.filter(d => d.isOnline).length} online
                </span>
                <span className="trip-count" style={{ color: '#3B82F6' }}>
                  {filteredDrivers.filter(d => d.isOnTrip).length} on trips
                </span>
              </div>
            </div>
            
            <div className="drivers-list">
              {filteredDrivers.length > 0 ? (
                filteredDrivers.map((driver) => {
                  const driverTrip = activeTrips.find(trip => trip.driverId === driver.id);
                  return (
                    <div 
                      key={driver.id}
                      className={`driver-card ${selectedDriver?.id === driver.id ? 'selected' : ''} ${driver.isOnline ? 'online' : 'offline'}`}
                      onClick={() => handleDriverSelect(driver)}
                    >
                      <div className="driver-header">
                        <div className="driver-avatar">
                          {driver.profileImage ? (
                            <img 
                              src={driver.profileImage} 
                              alt={driver.name}
                              onError={(e) => {
                                e.target.style.display = 'none';
                                e.target.nextElementSibling.style.display = 'flex';
                              }}
                            />
                          ) : null}
                          <div 
                            className="avatar-placeholder"
                            style={{ display: driver.profileImage ? 'none' : 'flex' }}
                          >
                            {driver.name?.charAt(0)?.toUpperCase() || '?'}
                          </div>
                          <div className={`status-indicator ${driver.isOnline ? 'online' : 'offline'}`} />
                        </div>
                        
                        <div className="driver-info">
                          <h4>{driver.name}</h4>
                          <p className="vehicle-info">{driver.vehicleInfo}</p>
                          <p className="license-info">{driver.licenseNumber}</p>
                          <p className="driver-id">ID: {driver.id.substring(0, 8)}...</p>
                          <p className="driver-email">{driver.email}</p>
                        </div>
                        
                        <div className="driver-status">
                          <span className={`status-badge ${driver.isOnline ? (driver.isOnTrip ? 'active' : 'online') : 'offline'}`}>
                            {driver.isOnline ? (driver.isOnTrip ? 'ON TRIP' : 'ONLINE') : 'OFFLINE'}
                          </span>
                        </div>
                      </div>

                      {driver.isOnTrip && driverTrip ? (
                        <div className="driver-metrics">
                          <div className="metric">
                            <span className="metric-label">Speed</span>
                            <span 
                              className="metric-value" 
                              style={{ color: getSpeedColor(driverTrip.currentSpeed) }}
                            >
                              {driverTrip.currentSpeed.toFixed(0)} km/h
                              {driverTrip.isSpeeding && <span className="speed-warning"> ⚠️</span>}
                            </span>
                          </div>
                          <div className="metric">
                            <span className="metric-label">Safety</span>
                            <span 
                              className="metric-value"
                              style={{ color: getSafetyScoreColor(driverTrip.safetyScore) }}
                            >
                              {driverTrip.safetyScore}%
                            </span>
                          </div>
                          <div className="metric">
                            <span className="metric-label">Duration</span>
                            <span className="metric-value">
                              {formatDuration(driverTrip.duration)}
                            </span>
                          </div>
                          <div className="metric">
                            <span className="metric-label">Distance</span>
                            <span className="metric-value">
                              {formatDistance(driverTrip.distance)}
                            </span>
                          </div>
                        </div>
                      ) : driver.isOnline ? (
                        <div className="driver-metrics idle">
                          <div className="metric">
                            <span className="metric-label">Status</span>
                            <span className="metric-value idle-text">Idle</span>
                          </div>
                          <div className="metric">
                            <span className="metric-label">Last Active</span>
                            <span className="metric-value">
                              {formatTimeAgo(driver.lastSeen || driver.lastUpdate)}
                            </span>
                          </div>
                          <div className="metric">
                            <span className="metric-label">Total Trips</span>
                            <span className="metric-value">
                              {driver.totalTrips || 0}
                            </span>
                          </div>
                          <div className="metric">
                            <span className="metric-label">Rating</span>
                            <span className="metric-value">
                              {driver.rating || 0}/5
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="offline-message">
                          <span className="offline-text">Driver is offline</span>
                          <span className="last-seen">
                            Last seen: {formatTimeAgo(driver.lastSeen || driver.lastUpdate)}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="empty-state">
                  <div className="empty-icon">🚗</div>
                  <h3>No drivers found</h3>
                  <p>
                    {searchTerm || statusFilter !== "all" 
                      ? "Try adjusting your search or filters"
                      : "No drivers available in the system"
                    }
                  </p>
                  {(searchTerm || statusFilter !== "all") && (
                    <button 
                      className="clear-filters-btn"
                      onClick={() => {
                        setSearchTerm("");
                        setStatusFilter("all");
                      }}
                    >
                      Clear All Filters
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Map/Details Panel */}
          <div className="details-panel">
            {mapView ? (
              // Real Google Map View
              <div className="map-container">
                <div className="map-header">
                  <h3>Live Driver Locations - Pakistan</h3>
                  <span className="markers-count">
                    {getMapMarkers().length} drivers on trips with location
                  </span>
                </div>
                <div className="google-map-wrapper">
                  <LoadScript googleMapsApiKey={GOOGLE_MAPS_API_KEY}>
                    <GoogleMap
                      mapContainerStyle={mapContainerStyle}
                      center={center}
                      zoom={6}
                      options={mapOptions}
                      onLoad={handleMapLoad}
                    >
                      {getMapMarkers().map((marker) => (
                        <Marker
                          key={marker.id}
                          position={marker.position}
                          onClick={() => handleMarkerClick(marker)}
                          icon={{
                            path: window.google?.maps?.SymbolPath?.CIRCLE || "",
                            scale: 12,
                            fillColor: getMarkerColor(marker.speed, marker.safetyScore),
                            fillOpacity: 1,
                            strokeWeight: 2,
                            strokeColor: "#ffffff"
                          }}
                        />
                      ))}
                      
                      {selectedMarker && (
                        <InfoWindow
                          position={selectedMarker.position}
                          onCloseClick={() => setSelectedMarker(null)}
                        >
                          <div className="marker-info-window">
                            <h4>{selectedMarker.name}</h4>
                            <p><strong>Vehicle:</strong> {selectedMarker.vehicleType}</p>
                            <p><strong>Speed:</strong> <span style={{ color: getSpeedColor(selectedMarker.speed) }}>
                              {selectedMarker.speed.toFixed(0)} km/h
                            </span></p>
                            <p><strong>Safety Score:</strong> <span style={{ color: getSafetyScoreColor(selectedMarker.safetyScore) }}>
                              {selectedMarker.safetyScore}%
                            </span></p>
                            <p><strong>Status:</strong> {selectedMarker.isSpeeding ? "⚠️ SPEEDING" : "Normal"}</p>
                            <p><strong>License:</strong> {selectedMarker.licenseNumber}</p>
                            <p><strong>Phone:</strong> {selectedMarker.phone}</p>
                            <button 
                              className="view-details-btn"
                              onClick={() => {
                                const driver = drivers.find(d => d.id === selectedMarker.id);
                                if (driver) {
                                  setSelectedDriver(driver);
                                  setMapView(false);
                                }
                              }}
                            >
                              View Details
                            </button>
                          </div>
                        </InfoWindow>
                      )}
                    </GoogleMap>
                  </LoadScript>
                  
                  {!mapLoaded && (
                    <div className="map-loading-overlay">
                      <div className="loading-spinner"></div>
                      <p>Loading Google Maps...</p>
                    </div>
                  )}
                  
                  <div className="map-legend">
                    <div className="legend-item">
                      <span className="legend-dot" style={{backgroundColor: "#dc2626"}}></span>
                      <span>Very High Speed (&gt;100 km/h)</span>
                    </div>
                    <div className="legend-item">
                      <span className="legend-dot" style={{backgroundColor: "#ef4444"}}></span>
                      <span>High Speed (&gt;85 km/h)</span>
                    </div>
                    <div className="legend-item">
                      <span className="legend-dot" style={{backgroundColor: "#f59e0b"}}></span>
                      <span>Moderate Speed (70-85 km/h)</span>
                    </div>
                    <div className="legend-item">
                      <span className="legend-dot" style={{backgroundColor: "#10b981"}}></span>
                      <span>Good Speed (40-70 km/h)</span>
                    </div>
                    <div className="legend-item">
                      <span className="legend-dot" style={{backgroundColor: "#3b82f6"}}></span>
                      <span>Normal/Slow Speed (&lt;40 km/h)</span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              // Details View - Enhanced to match TripManagement
              <div className="details-container">
                {selectedDriver ? (
                  <>
                    <div className="driver-detail-header">
                      <div className="driver-detail-title">
                        <h3>Driver Details</h3>
                        <span className="driver-id">ID: {selectedDriver.id}</span>
                      </div>
                      <span className={`status-badge large ${selectedDriver.isOnline ? (selectedDriver.isOnTrip ? 'active' : 'online') : 'offline'}`}>
                        {selectedDriver.isOnline ? (selectedDriver.isOnTrip ? 'ON TRIP' : 'ONLINE') : 'OFFLINE'}
                      </span>
                    </div>
                    
                    <div className="driver-detail-content">
                      <div className="detail-section">
                        <h4>Driver Information</h4>
                        <div className="detail-grid">
                          <div className="detail-item">
                            <span className="detail-label">Name</span>
                            <span className="detail-value">{selectedDriver.name}</span>
                          </div>
                          <div className="detail-item">
                            <span className="detail-label">Vehicle</span>
                            <span className="detail-value">{selectedDriver.vehicleInfo}</span>
                          </div>
                          <div className="detail-item">
                            <span className="detail-label">License</span>
                            <span className="detail-value license-number">{selectedDriver.licenseNumber}</span>
                          </div>
                          <div className="detail-item">
                            <span className="detail-label">Phone</span>
                            <span className="detail-value">{selectedDriver.phone}</span>
                          </div>
                          <div className="detail-item">
                            <span className="detail-label">Email</span>
                            <span className="detail-value">{selectedDriver.email}</span>
                          </div>
                          <div className="detail-item">
                            <span className="detail-label">Account Status</span>
                            <span className="detail-value">
                              <span className={`status-dot ${selectedDriver.accountStatus === 'active' ? 'active' : 'inactive'}`}></span>
                              {selectedDriver.accountStatus}
                            </span>
                          </div>
                          <div className="detail-item">
                            <span className="detail-label">Total Trips</span>
                            <span className="detail-value">{selectedDriver.totalTrips || 0}</span>
                          </div>
                          <div className="detail-item">
                            <span className="detail-label">Rating</span>
                            <span className="detail-value">{selectedDriver.rating || 0}/5</span>
                          </div>
                        </div>
                      </div>

                      {selectedDriver.isOnTrip && selectedDriver.currentTrip ? (
                        <>
                          <div className="detail-section">
                            <h4>Current Trip Status</h4>
                            <div className="metrics-grid">
                              <div className="metric-card">
                                <div className="metric-icon">🚀</div>
                                <div className="metric-info">
                                  <span 
                                    className="metric-value" 
                                    style={{ color: getSpeedColor(selectedDriver.currentSpeed) }}
                                  >
                                    {selectedDriver.currentSpeed?.toFixed(0) || 0} km/h
                                  </span>
                                  <span className="metric-label">Current Speed</span>
                                </div>
                              </div>
                              <div className="metric-card">
                                <div className="metric-icon">🛡️</div>
                                <div className="metric-info">
                                  <span 
                                    className="metric-value" 
                                    style={{ color: getSafetyScoreColor(selectedDriver.safetyScore) }}
                                  >
                                    {selectedDriver.safetyScore || 100}%
                                  </span>
                                  <span className="metric-label">Safety Score</span>
                                </div>
                              </div>
                              <div className="metric-card">
                                <div className="metric-icon">⏱️</div>
                                <div className="metric-info">
                                  <span className="metric-value">
                                    {formatDuration(selectedDriver.currentTrip.duration || 0)}
                                  </span>
                                  <span className="metric-label">Trip Duration</span>
                                </div>
                              </div>
                              <div className="metric-card">
                                <div className="metric-icon">📍</div>
                                <div className="metric-info">
                                  <span className="metric-value">
                                    {formatDistance(selectedDriver.currentTrip.distance || 0)}
                                  </span>
                                  <span className="metric-label">Distance</span>
                                </div>
                              </div>
                            </div>
                          </div>

                          {selectedDriver.hasViolations && (
                            <div className="detail-section">
                              <h4>⚠️ Safety Violations</h4>
                              <div className="violations-list">
                                {selectedDriver.isSpeeding && (
                                  <div className="violation-item">
                                    <span className="violation-icon">🚨</span>
                                    <span>Speeding detected ({(selectedDriver.currentSpeed || 0).toFixed(0)} km/h)</span>
                                  </div>
                                )}
                                {selectedDriver.currentTrip?.hardBrakes > 0 && (
                                  <div className="violation-item">
                                    <span className="violation-icon">🛑</span>
                                    <span>{selectedDriver.currentTrip.hardBrakes} hard brake(s)</span>
                                  </div>
                                )}
                                {selectedDriver.currentTrip?.rapidAccels > 0 && (
                                  <div className="violation-item">
                                    <span className="violation-icon">⚡</span>
                                    <span>{selectedDriver.currentTrip.rapidAccels} rapid acceleration(s)</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="detail-section">
                            <h4>Trip Information</h4>
                            <div className="info-grid">
                              <div className="info-item">
                                <label>Start Time</label>
                                <span>{formatTime(selectedDriver.currentTrip.startTime)}</span>
                              </div>
                              <div className="info-item">
                                <label>Trip ID</label>
                                <span className="trip-id">{selectedDriver.currentTrip.id}</span>
                              </div>
                              <div className="info-item">
                                <label>Avg Speed</label>
                                <span>{(selectedDriver.currentTrip.avgSpeed || 0).toFixed(1)} km/h</span>
                              </div>
                              <div className="info-item">
                                <label>Max Speed</label>
                                <span>{(selectedDriver.currentTrip.maxSpeed || 0).toFixed(1)} km/h</span>
                              </div>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="detail-section">
                          <h4>Current Status</h4>
                          <div className="idle-status">
                            <div className="idle-icon">{selectedDriver.isOnline ? '⏸️' : '🔴'}</div>
                            <div className="idle-info">
                              <p>Driver is {selectedDriver.isOnline ? 'online but not on a trip' : 'offline'}</p>
                              <small>Last active: {formatTimeAgo(selectedDriver.lastSeen || selectedDriver.lastUpdate)}</small>
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="detail-section">
                        <h4>Recent Activity</h4>
                        <div className="activity-list">
                          <div className="no-activity">
                            <span className="no-activity-icon">✅</span>
                            <span>No recent alerts for this driver</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="no-selection">
                    <div className="selection-icon">👆</div>
                    <h3>Select a Driver</h3>
                    <p>Click on a driver from the list to view detailed information</p>
                    <div className="selection-hint">
                      <small>{drivers.length} drivers available</small>
                      <small>{activeTrips.length} active trips</small>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="monitoring-footer">
          <div className="system-info">
            <span className="info-item">
              <strong>Status:</strong> {getConnectionStatusDisplay().text}
            </span>
            <span className="info-item">
              <strong>Updated:</strong> {formatTimeAgo(lastUpdated)}
            </span>
            <span className="info-item">
              <strong>Drivers:</strong> {drivers.length} total, {getDriverStats().onlineCount} online
            </span>
            <span className="info-item">
              <strong>Trips:</strong> {activeTrips.length} active
            </span>
          </div>
          <div className="auto-refresh">
            <span>Real-time updates enabled</span>
            <button 
              className="refresh-btn small"
              onClick={handleRefresh}
              disabled={loading}
            >
              🔄 Refresh
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}