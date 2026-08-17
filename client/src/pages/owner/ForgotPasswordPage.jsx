import { useState } from 'react';
import BrandLogo from '../../components/ui/BrandLogo.jsx';
import { useNavigate, Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import PageLayout from '../../components/ui/PageLayout.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Input from '../../components/ui/Input.jsx';
import Button from '../../components/ui/Button.jsx';

export default function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMessage('');
    if (!email.trim()) {
      setError('Email is required.');
      return;
    }
    setLoading(true);
    try {
      const { data } = await axios.post('/auth/forgot-password', { email: email.trim() });
      setSuccessMessage(data.message || "If an account exists for this email, we've sent a reset code.");
      setStep(2);
    } catch (err) {
      if (err.response?.status === 503) {
        setError('Email is not configured. Please contact support.');
      } else {
        setError(err.response?.data?.error || 'Failed to send reset code.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError('');
    if (!otp.trim() || !newPassword || !confirmPassword) {
      setError('Reset code, new password and confirm password are required.');
      return;
    }
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      await axios.post('/auth/reset-password', {
        email: email.trim(),
        otp: otp.trim(),
        newPassword,
      });
      navigate('/login?reset=success', { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Invalid or expired reset code.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageLayout>
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="flex justify-center"><BrandLogo size={72} showWordmark /></div>
          {/* Team members go through this too now — it used to look up only the
              owner, so everyone else got the "if an account exists" line and no
              email, forever. */}
          <p className="mt-2 text-sm text-gray-500">Owner or team member – reset password</p>
        </div>
        <Card className="!rounded-2xl shadow-lg">
          {step === 1 ? (
            <>
              <h2 className="mb-4 text-xl font-semibold text-gray-900">Forgot password</h2>
              <p className="mb-4 text-sm text-gray-600">
                Enter your email and we&apos;ll send you a one-time code to reset your password.
              </p>
              <form onSubmit={handleRequestOtp} className="space-y-4">
                {error && <Alert variant="error">{error}</Alert>}
                <Input
                  type="email"
                  label="Email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
                <Button type="submit" disabled={loading} loading={loading} className="w-full">
                  Send reset code
                </Button>
              </form>
            </>
          ) : (
            <>
              <h2 className="mb-4 text-xl font-semibold text-gray-900">Enter reset code</h2>
              {successMessage && (
                <Alert variant="success" className="mb-4">
                  {successMessage}
                </Alert>
              )}
              <p className="mb-4 text-sm text-gray-600">
                Enter the 6-digit code we sent to <strong>{email}</strong> and your new password.
              </p>
              <form onSubmit={handleResetPassword} className="space-y-4">
                {error && <Alert variant="error">{error}</Alert>}
                <Input
                  type="text"
                  label="Reset code"
                  placeholder="000000"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  maxLength={6}
                  required
                  autoComplete="one-time-code"
                />
                <Input
                  type="password"
                  label="New password"
                  placeholder="At least 8 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                />
                <Input
                  type="password"
                  label="Confirm password"
                  placeholder="••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  autoComplete="new-password"
                />
                <Button type="submit" disabled={loading} loading={loading} className="w-full">
                  Reset password
                </Button>
              </form>
            </>
          )}
          <p className="mt-4 text-center text-sm text-gray-600">
            <Link to="/login" className="font-medium text-primary-600 hover:underline">
              Back to login
            </Link>
          </p>
        </Card>
      </div>
    </PageLayout>
  );
}
