import { createContext, useContext, useEffect, useMemo, useState, useCallback } from "react";
import {
  getCurrentCustomer,
  googleLoginCustomer,
  logoutCustomer,
  loginCustomer,
  updateCustomerProfile,
} from "./queries";
import { setCustomerAuthToken, clearCustomerAuthToken } from "./api";

const Ctx = createContext({
  customer: null,
  loading: true,
  login: async () => {},
  loginWithGoogle: async () => {},
  logout: async () => {},
  updateProfile: async () => {},
});

export function CustomerAuthProvider({ children }) {
  const [customer, setCustomer] = useState(null);
  const [loading, setLoading] = useState(true);

  // On first load, use the persistent httpOnly cookie. If it is available,
  // the frontend does not need to hold a token in JavaScript memory.
  useEffect(() => {
    getCurrentCustomer()
      .then((current) => {
        setCustomer(current);
      })
      .catch(() => setCustomer(null))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email, password, rememberMe) => {
    const result = await loginCustomer({ email, password, rememberMe });
    setCustomerAuthToken(result.token);
    setCustomer(result.customer);
    return result.customer;
  }, []);

  const loginWithGoogle = useCallback(async (credential) => {
    const result = await googleLoginCustomer({ credential });
    setCustomerAuthToken(result.token);
    setCustomer(result.customer);
    return result.customer;
  }, []);

  const logout = useCallback(async () => {
    await logoutCustomer().catch(() => {});
    clearCustomerAuthToken();
    setCustomer(null);
  }, []);

  const updateProfile = useCallback(async (payload) => {
    const updated = await updateCustomerProfile(payload);
    setCustomer(updated);
    return updated;
  }, []);

  const value = useMemo(
    () => ({ customer, loading, login, loginWithGoogle, logout, updateProfile }),
    [customer, loading, login, loginWithGoogle, logout, updateProfile]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCustomerAuth() {
  return useContext(Ctx);
}
