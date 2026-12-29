import React, { createContext, useContext, useEffect, useState } from 'react';
import api from '../api/axios';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const stored = localStorage.getItem('user');
    return stored ? JSON.parse(stored) : null;
  });

  // Every browser tab shares one login. If someone signs in as a different
  // user (or signs out) in another tab, follow it here too - otherwise this tab
  // keeps showing the old portal while its requests carry the new user's token,
  // which the server rejects with "insufficient role".
  useEffect(() => {
    function onStorage(e) {
      if (e.key !== 'token' && e.key !== 'user' && e.key !== null) return;
      const stored = localStorage.getItem('user');
      setUser(stored ? JSON.parse(stored) : null);
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  function saveSession(token, user) {
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(user));
    setUser(user);
  }

  // Returns either { done: true, user } for teacher/admin (or if OTP isn't
  // required), or { done: false, requiresOtp: true, email, devOtp?, message }
  // for a parent account, which still needs verifyLoginOtp() to complete.
  async function loginRequest(email, password) {
    const { data } = await api.post('/auth/login', { email, password });
    if (data.token) {
      saveSession(data.token, data.user);
      return { done: true, user: data.user };
    }
    return {
      done: false,
      requiresOtp: true,
      email: data.email,
      devOtp: data.devOtp,
      message: data.message
    };
  }

  async function verifyLoginOtp(email, otp) {
    const { data } = await api.post('/auth/login/verify-otp', { email, otp });
    saveSession(data.token, data.user);
    return data.user;
  }

  async function registerParent(payload) {
    const { data } = await api.post('/auth/parent/register', payload);
    saveSession(data.token, data.user);
    return data.user;
  }

  // After a parent changes their name or email the server hands back a fresh login token
  function updateSession(token, user) {
    saveSession(token, user);
  }

  function logout() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    sessionStorage.removeItem('due_toast_shown');
    sessionStorage.removeItem('pending_toast_shown');
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, loginRequest, verifyLoginOtp, registerParent, updateSession, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}