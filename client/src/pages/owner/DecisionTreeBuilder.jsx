import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Card from '../../components/ui/Card.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import TreeFlowBuilder from './TreeFlowBuilder.jsx';

export default function DecisionTreeBuilder() {
  const [restaurant, setRestaurant] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    axios
      .get('/restaurants/me')
      .then(({ data }) => setRestaurant(data))
      .catch(() => setRestaurant(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="p-8 text-gray-500">Loading...</div>;

  if (restaurant && !hasPlanFeature(restaurant, 'decisionTree')) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <PageHeader title="Ordering Flow" description="Configure guided ordering for customers." />
        <Card className="border-l-4 border-l-primary-500">
          <p className="text-gray-700">Upgrade your plan to customize the guided ordering flow.</p>
          <p className="mt-2 text-sm text-gray-500">Contact us for a demo or to upgrade.</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <PageHeader
        title="Ordering Flow"
        description="Build a guided category tree for customer ordering"
      />
      <div className="mt-6">
        <TreeFlowBuilder
          getUrl="/restaurants/me/guided-flow"
          putUrl="/restaurants/me/guided-flow"
          enableLabel="Enable guided flow"
        />
      </div>
    </div>
  );
}
