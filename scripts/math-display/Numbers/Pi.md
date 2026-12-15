The length of a circle divided by its width, the same for every circle.

$$
\pi = 3.141\,592\,653\,589\,793\ldots \qquad O = 2\pi r \qquad A = \pi r^2
$$

## A slow way to find it

$$
\frac{\pi}{4} = 1 - \frac{1}{3} + \frac{1}{5} - \frac{1}{7} + \dots
$$

It jumps from too much to too little and back. After 8 terms not even the first decimal is right:

```chart
{
  "type": "line",
  "title": "Getting closer to pi",
  "labels": ["1", "2", "3", "4", "5", "6", "7", "8"],
  "series": [
    { "name": "Sum so far", "values": [4, 2.6667, 3.4667, 2.8952, 3.3397, 2.976, 3.2837, 3.0171] },
    { "name": "Pi", "values": [3.1416, 3.1416, 3.1416, 3.1416, 3.1416, 3.1416, 3.1416, 3.1416] }
  ]
}
```

## Its first 100 decimals

```chart
type: bar
title: How often each digit is there
Digit, Times
0, 8
1, 8
2, 12
3, 11
4, 10
5, 8
6, 9
7, 8
8, 12
9, 14
```

As far as anybody has counted, every digit comes equally often in the long run. Nobody has proved it.

It also shows up where there is no circle to be seen: in [[Bell curve]], [[Integral]] and [[Sums and products]]. Angles are measured with it, see [[Sine and cosine]].

#equation #chart #number
