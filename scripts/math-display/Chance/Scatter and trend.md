Five measurements, and the line that fits them best.

| x | y |
| --- | --- |
| 1 | 2 |
| 2 | 3 |
| 3 | 5 |
| 4 | 4 |
| 5 | 6 |

```chart
type: scatter
title: Five measurements
data: table
```

The line with the smallest sum of squares goes through the two means, with this slope:

$$
a = \frac{\sum (x_i - \bar{x})(y_i - \bar{y})}{\sum (x_i - \bar{x})^2} = \frac{9}{10}
$$

graph: y = 0.9x + 1.3, x from 0 to 6, y from 0 to 7

How well do they fit? The correlation is $r = 0.9$, where 1 would be exactly on a line.

$$
r = \frac{\sum (x_i - \bar{x})(y_i - \bar{y})}{\sqrt{\sum (x_i - \bar{x})^2 \sum (y_i - \bar{y})^2}} = \frac{9}{\sqrt{10 \cdot 10}}
$$

The line itself is in [[Straight line]], and the means in [[Mean and spread]].

#chart #graph #equation
