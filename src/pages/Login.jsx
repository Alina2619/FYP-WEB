import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import "./Login.css";
import logo from "../assets/logo.png";

export default function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {

    const circles = document.querySelectorAll('.login-circle');
    circles.forEach(circle => {
      circle.style.animation = 'rotate 20s linear infinite';
    });

    return () => {

      circles.forEach(circle => {
        circle.style.animation = 'none';
      });
    };
  }, []);

 const handleLogin = async (e) => {
  e.preventDefault();
  

  if (!username.trim() || !password.trim()) {
    alert(" Please fill in all fields!");
    return;
  }
  
  setIsLoading(true);


  setTimeout(() => {
    if (username === "admin" && password === "drivemate7") {
      navigate("/Dashboard"); 
    } else {
      alert(" Invalid credentials!");
    }
    setIsLoading(false);
  }, 1000);
};

  const togglePasswordVisibility = () => {
    setShowPassword(!showPassword);
  };

  const handleKeyPress = (e) => {
    if (e.key === 'Enter') {
      handleLogin(e);
    }
  };

  return (
    <div className="login-container">
      
      <div className="login-circle circle-1"></div>
      <div className="login-circle circle-2"></div>
      <div className="login-circle circle-3"></div>
      
      <div className="login-content">
 
        <div className="login-logo-container">
          <img src={logo} alt="DriveMate AI Logo" className="login-logo" />
          <h1 className="login-main-title">DriveMate AI</h1>
          <p className="login-subtitle">Guardian AI For Every Mile</p>
        </div>

        <div className="login-form-container">
          <div className="login-form-box">
            <h2 className="login-title">Admin Login</h2>
            
            <form onSubmit={handleLogin} className="login-form">
              <div className="form-group">
                <label className="form-label">Username</label>
                <div className="input-container">
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter username"
                    className="form-input"
                    required
                    disabled={isLoading}
                    onKeyPress={handleKeyPress}
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Password</label>
                <div className="input-container">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="form-input"
                    required
                    disabled={isLoading}
                    onKeyPress={handleKeyPress}
                  />
                  <button 
                    type="button"
                    className="password-toggle"
                    onClick={togglePasswordVisibility}
                    disabled={isLoading}
                  >
                    {showPassword ? "🔒" : "👁️"}
                  </button>
                </div>
              </div>

              <button 
                type="submit" 
                className={`login-btn ${isLoading ? 'loading' : ''}`}
                disabled={isLoading || !username.trim() || !password.trim()}
              >
                {isLoading ? (
                  <>
                    <div className="spinner"></div>
                    Logging in...
                  </>
                ) : (
                  'Login'
                )}
              </button>
            </form>

            <div className="demo-credentials">
              <p><strong>Demo Credentials:</strong></p>
              <p>Username: <span>admin</span></p>
              <p>Password: <span>drivemate7</span></p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}