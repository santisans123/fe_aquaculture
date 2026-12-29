// components/Chart.tsx
import React from 'react';
import dayjs from 'dayjs';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend
);

interface ChartProps {
  data: {
    predicted: {
      acidity: number[];
      oxygen: number[];
      salinity: number[];
      temperature: number[];
    };
    forecastDates?: string[];
  };
}

const ChartAcidicity: React.FC<ChartProps> = ({ data }) => {
  const chartData = {
    labels: data.predicted.temperature.map((_, index) =>
      data.forecastDates?.[index] ? dayjs(data.forecastDates[index]).format('DD MMM') : `Point ${index + 1}`
    ),
    datasets: [
      {
        label: 'Predicted Temperature',
        data: data.predicted.temperature,
        borderColor: 'rgba(253, 186, 116, 1)',
        backgroundColor: 'rgba(253, 186, 116, 0.3)',
      },
    ],
  };

  return <Line data={chartData} />;
};

export default ChartAcidicity;
