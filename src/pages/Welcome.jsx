import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import "./Welcome.css";
import logo from "../assets/logo.png";

export default function Welcome() {
  const navigate = useNavigate();
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    // Background rotation animation
    const circles = document.querySelectorAll('.background-circle');
    circles.forEach(circle => {
      circle.style.animation = 'rotate 15s linear infinite';
    });

    // Progress bar animation
    const totalDuration = 3000; // 3 seconds
    const intervalTime = 50;
    let currentProgress = 0;

    const progressInterval = setInterval(() => {
      currentProgress += (intervalTime / totalDuration) * 100;
      if (currentProgress > 100) currentProgress = 100;
      setProgress(currentProgress);
    }, intervalTime);

    // Navigate after 3 seconds
    const timer = setTimeout(() => {
      navigate("/Login");
    }, totalDuration);

    return () => {
      clearTimeout(timer);
      clearInterval(progressInterval);
      circles.forEach(circle => {
        circle.style.animation = 'none';
      });
    };
  }, [navigate]);

  return (
    <div className="welcome-container">
      {/* Background Circles */}
      <div className="background-circle circle-1"></div>
      <div className="background-circle circle-2"></div>
      <div className="background-circle circle-3"></div>
      
      {/* Main Content */}
      <div className="welcome-content">
        <div className="logo-container">
          <img src={logo} alt="DriveMate AI Logo" className="welcome-logo" />
        </div>
        
        <h1 className="title-text">DriveMate AI</h1>
        <p className="tagline-text">Guardian AI For Every Mile</p>
        
        <div className="welcome-message">
          <span>Welcome To The App</span>
        </div>
        
        {/* Progress Bar */}
        <div className="progress-container">
          <div 
            className="progress-bar" 
            style={{ transform: `scaleX(${progress / 100})` }}
          ></div>
        </div>
      </div>
    </div>
  );
}