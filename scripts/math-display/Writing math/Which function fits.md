Start from what you see happen, and follow the arrows.

```mermaid
flowchart TD
  A{Does it repeat?}
  A -- yes --> B{Does it die out?}
  B -- no --> C([Sine and cosine])
  B -- yes --> D([Damped wave])
  A -- no --> E{Does it jump?}
  E -- yes --> F([Steps and signs])
  E -- no --> G{How does it grow?}
  G -- the same every step --> H([Straight line])
  G -- by a percentage --> I([Exponential growth])
  G -- until it is full --> J([Logistic curve])
  G -- slower and slower --> K([Logarithm])
```

The stars at the ends: [[Sine and cosine]], [[Damped wave]], [[Steps and signs]], [[Straight line]], [[Exponential growth]], [[Logistic curve]] and [[Logarithm]].

## How they hang together

```mermaid
mindmap
  root((Functions))
    Algebraic
      Straight line
      Parabola
      Polynomials
      Roots
    Exponential
      Growth
      Logarithm
      Logistic curve
      Bell curve
    Trigonometric
      Sine and cosine
      Tangent
      Damped wave
    Stepwise
      Absolute value
      Steps and signs
```

All of them can go in a graph, see [[All the functions]].

#diagram #guide
